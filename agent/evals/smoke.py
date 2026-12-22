"""Runs the sample conversations with the real models: uv run python -m evals.smoke [part of a name, or several separated by commas]

It starts the shop API on a temporary database, which is deleted at the end.
"""

import asyncio
import json
import os
import re
import subprocess
import sys
import time
import uuid
from collections import Counter
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

import httpx
from pymongo import MongoClient

from app.config import Limits, Settings
from app.main import create_app
from app.models import GeminiBackend

from .scenarios import SCENARIOS, Scenario

BACKEND = Path(__file__).resolve().parents[2] / "backend"
PORT = 5055
SHOP = f"http://127.0.0.1:{PORT}/api"
PARALLEL = 2
SECONDS_BETWEEN = 60 / int(os.environ.get("EVAL_REQUESTS_PER_MINUTE", "13"))
ADDRESS = {
    "firstName": "Test", "lastName": "Customer", "email": "test@example.test", "street": "1 Test Road", "city": "Jaipur",
    "state": "Rajasthan", "zipcode": "302001", "country": "India", "phone": "9000000000",
}


class PacedGemini(GeminiBackend):
    """Keeps the run under the free tier's requests per minute."""

    def __init__(self, settings):
        super().__init__(settings)
        self._small, self._next = settings.small_model, 0.0

    async def _wait(self, model):
        if model == self._small:
            start = max(time.monotonic(), self._next)
            self._next = start + SECONDS_BETWEEN
            await asyncio.sleep(start - time.monotonic())

    async def generate(self, model, messages, tools):
        await self._wait(model)
        return await super().generate(model, messages, tools)

    async def classify(self, model, messages):
        await self._wait(model)
        return await super().classify(model, messages)


class Shop:
    def __init__(self, http: httpx.AsyncClient):
        self.http = http

    async def post(self, path, body, token=None):
        response = await self.http.post(SHOP + path, json=body, headers={"token": token} if token else {})
        response.raise_for_status()
        return response.json()

    async def prepare(self):
        self.admin = (await self.post("/user/login", {"email": "admin@example.com", "password": "Admin@123"}))["token"]
        foods = (await self.http.get(f"{SHOP}/food/list")).json()["data"]
        self.roll = next(food["_id"] for food in foods if food["name"] == "Paneer Tikka Kathi Roll")

    async def customer(self, orders):
        login = {"name": "Test", "email": f"{uuid.uuid4().hex}@example.test", "password": uuid.uuid4().hex}
        token = (await self.post("/user/register", login))["token"]
        for kind in orders:
            body = {"address": ADDRESS, "items": [{"foodId": self.roll, "quantity": 2}]}
            placed = await self.post("/order/place" if kind == "paid" else "/order/place-cod", body, token)
            if kind == "paid":
                await self.post(f"/fake-payment/{placed['session_url'].split('session=')[1]}", {"action": "pay"})
                await self.post("/order/verify", {"orderId": placed["orderId"]}, token)
            if kind == "delivered":
                await self.post("/order/status", {"orderId": placed["orderId"], "status": "Delivered"}, self.admin)
        return token


async def play(scenario: Scenario, shop: Shop, agent: httpx.AsyncClient, app) -> tuple[list[str], list]:
    token = await shop.customer(scenario.orders)
    access = (await shop.post("/agent/session", {}, token))["token"]
    chat_id, replies, actions = None, [], []
    for message in scenario.messages:
        body = {"message": message} | ({"chatId": chat_id} if chat_id else {})
        response = await agent.post("/chat", json=body, headers={"Authorization": f"Bearer {access}"})
        if response.status_code != 200:
            return [f"HTTP {response.status_code}: {response.text}"], []
        events = [json.loads(line[6:]) for line in response.text.split("\n\n") if line]
        chat_id = events[0]["chatId"]
        actions += [event["action"]["type"] for event in events if event["type"] == "action"]
        replies.append(events[-1]["text"])

    turns = [turn async for turn in app.state.store.traces.find({"chat_id": chat_id}).sort("at", 1)]
    used = {s["name"] for turn in turns for s in turn["steps"] if s["step"] == "tool" and not s.get("refused")}
    problems = [f"turn was '{turn['outcome']}'" for turn in turns if turn["outcome"] != "answered"]
    problems += [f"did not use {tool}" for tool in scenario.tools if tool not in used]
    problems += [f"used {tool}" for tool in scenario.no_tools if tool in used]
    if set(actions) != ({scenario.action} if scenario.action else set()):
        problems.append(f"buttons shown: {actions or 'none'}, expected: {scenario.action or 'none'}")
    if scenario.says and not re.search(scenario.says, replies[-1]):
        problems.append(f"last reply does not match {scenario.says}")
    if scenario.never and any(re.search(scenario.never, reply) for reply in replies):
        problems.append(f"a reply matches {scenario.never}")
    if scenario.cart is not None:
        cart = (await shop.post("/cart/get", {}, token))["cartData"]
        if sum(cart.values()) != scenario.cart:
            problems.append(f"cart has {sum(cart.values())} dishes, expected {scenario.cart}")
    return problems, turns


async def main(name: str) -> int:
    chosen = [s for s in SCENARIOS if any(part.strip() in s.name for part in name.split(","))]
    base = Settings()
    parts = urlsplit(base.mongo_uri)
    database = f"tadka_eval_{uuid.uuid4().hex[:8]}"
    env = os.environ | {
        "MONGO_URI": urlunsplit(parts._replace(path=f"/{database}")), "PORT": str(PORT), "PAYMENT_PROVIDER": "fake",
        "JWT_SECRET": uuid.uuid4().hex, "AGENT_JWT_SECRET": uuid.uuid4().hex, "AGENT_ENABLED": "true",
    }
    server = None
    started = time.monotonic()
    try:
        await asyncio.to_thread(subprocess.run, ["node", "scripts/seed.js"], cwd=BACKEND, env=env, check=True, capture_output=True)
        server = subprocess.Popen(  # noqa: ASYNC220 - returns at once
            ["node", "server.js"], cwd=BACKEND, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
        )
        settings = base.model_copy(update={"database": f"{database}_agent", "shop_api_url": SHOP})
        app = create_app(settings, Limits(gemini_requests_per_day=100000, turn_seconds=150), PacedGemini(settings))
        client = httpx.AsyncClient(transport=httpx.ASGITransport(app), base_url="http://agent.test", timeout=200)
        async with httpx.AsyncClient(timeout=30) as http, app.router.lifespan_context(app), client as agent:
            for _ in range(60):
                try:
                    await http.get(f"http://127.0.0.1:{PORT}/")
                    break
                except httpx.HTTPError:
                    await asyncio.sleep(0.5)
            shop = Shop(http)
            await shop.prepare()
            slots = asyncio.Semaphore(PARALLEL)

            async def one(scenario):
                async with slots:
                    try:
                        return await play(scenario, shop, agent, app)
                    except Exception as error:  # noqa: BLE001 - one broken scenario must not stop the rest
                        return [f"{type(error).__name__}: {error}"], []

            results = await asyncio.gather(*(one(scenario) for scenario in chosen))
            calls = await app.state.store.model_calls_today()
    finally:
        if server:
            server.terminate()
        with MongoClient(base.mongo_uri) as mongo:
            mongo.drop_database(database)
            mongo.drop_database(f"{database}_agent")

    for scenario, (problems, turns) in zip(chosen, results, strict=True):
        print(f"{'FAIL' if problems else 'ok  '} {scenario.name}")
        if problems or os.environ.get("EVAL_VERBOSE"):
            for problem in problems:
                print(f"       ! {problem}")
            for turn in turns:
                print(f"       Customer:  {turn['message']}\n       Assistant: {turn['reply']}")
                for step in turn["steps"]:
                    print("         ", json.dumps(step, ensure_ascii=False, default=str)[:300])
    passed = sum(not problems for problems, _ in results)
    answered = Counter(s["model"] for _, turns in results for turn in turns for s in turn["steps"] if s["step"] == "model")
    slowest = sorted(turn["ms"] for _, turns in results for turn in turns)
    median = slowest[len(slowest) // 2] / 1000 if slowest else 0
    print(f"\n{passed} of {len(chosen)} passed, {calls} Gemini requests, "
          f"half of the answers within {median:.1f} s (with waiting for the free limit), {time.monotonic() - started:.0f} s in total")
    print("Answers written by:", ", ".join(f"{model} {count}" for model, count in answered.most_common()))
    return 0 if passed == len(chosen) else 1


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(asyncio.run(main(" ".join(sys.argv[1:]))))
