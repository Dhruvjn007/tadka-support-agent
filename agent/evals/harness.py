"""Starts the real shop API on a temporary database, with the real agent in front of it. Everything is deleted at the end."""

import asyncio
import json
import os
import subprocess
import time
import uuid
from contextlib import asynccontextmanager
from contextvars import ContextVar
from datetime import UTC, datetime, timedelta
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

import httpx
from bson import ObjectId
from langchain_core.messages import AIMessage
from pymongo import MongoClient

from app.config import Limits, Settings
from app.main import create_app
from app.models import GeminiBackend, RouteChoice
from app.text import OBJECT_ID

BACKEND = Path(__file__).resolve().parents[2] / "backend"
SECONDS_BETWEEN = 60 / int(os.environ.get("EVAL_REQUESTS_PER_MINUTE", "13"))
ADDRESS = {
    "firstName": "Test", "lastName": "Customer", "email": "test@example.test", "street": "1 Test Road", "city": "Jaipur",
    "state": "Rajasthan", "zipcode": "302001", "country": "India", "phone": "9000000000",
}

# Only in the test database: the dishes that the golden queries talk about.
PIZZERIA = {"slug": "napoli-pizza-house", "name": "Napoli Pizza House", "address": "7 C-Scheme, Jaipur", "minOrder": 0, "active": True}
DISHES = [
    ("Margherita Pizza", "Tomato, mozzarella and basil. Vegetarian", 249, "Pizza"),
    ("Farmhouse Pizza", "Onion, capsicum, mushroom and tomato. Vegetarian", 329, "Pizza"),
    ("Penne Arrabbiata", "Penne in a spicy tomato and chilli sauce. Vegetarian", 229, "Pasta"),
    ("Spaghetti Aglio Olio", "Spaghetti with garlic, olive oil and chilli flakes. Vegetarian", 219, "Pasta"),
    ("Cheeseburger", "Chicken patty with cheese, lettuce and house sauce", 179, "Burger"),
    ("Cheese Sandwich", "Grilled cheese sandwich. Vegetarian", 99, "Sandwich"),
    ("Coke", "Chilled 300 ml can", 40, "Drinks"),
]

recorder: ContextVar["Recorder | None"] = ContextVar("recorder", default=None)


class QuotaUsedUp(Exception):
    pass


class Recorder:
    """Writes down what the models said in one conversation. IDs differ between runs, so they are numbered."""

    def __init__(self, script: list | None = None):
        self.ids: list[str] = []
        self.said: list[dict] = []
        self.script = list(script or [])

    def see(self, messages) -> None:
        for message in messages:
            for found in OBJECT_ID.findall(str(message.content)):
                if found not in self.ids:
                    self.ids.append(found)

    def hide(self, value):
        text = json.dumps(value, ensure_ascii=False)
        for i, known in enumerate(self.ids):
            text = text.replace(known, f"<id {i}>")
        return json.loads(text)

    def show(self, value):
        text = json.dumps(value, ensure_ascii=False)
        for i, known in reversed(list(enumerate(self.ids))):
            text = text.replace(f"<id {i}>", known)
        return json.loads(text)

    def next(self, kind: str):
        if not self.script or self.script[0]["kind"] != kind:
            raise RuntimeError("The assistant now asks the model for something that was not recorded. Record this chat again.")
        return self.show(self.script.pop(0)["value"])


class PacedGemini(GeminiBackend):
    """Keeps a run under the free tier's requests per minute, and records what the models say."""

    def __init__(self, settings):
        super().__init__(settings)
        self._next = {}
        self.used_up = False

    async def _call(self, call, model, *args):
        if self.used_up:
            raise QuotaUsedUp
        start = max(time.monotonic(), self._next.get(model, 0))
        self._next[model] = start + SECONDS_BETWEEN
        await asyncio.sleep(max(0, start - time.monotonic()))
        try:
            return await call(model, *args)
        except Exception as error:
            if "perday" in str(error).lower().replace(" ", "") and model == self._settings.small_model:
                self.used_up = True
            raise

    async def generate(self, model, messages, tools):
        answer = await self._call(super().generate, model, messages, tools)
        if notes := recorder.get():
            notes.see(messages)
            calls = [{"name": c["name"], "args": c["args"], "id": c["id"]} for c in answer.tool_calls]
            notes.said.append({"kind": "answer", "value": notes.hide({"text": answer.text, "calls": calls})})
        return answer

    async def classify(self, model, messages, schema):
        choice = await self._call(super().classify, model, messages, schema)
        if notes := recorder.get():
            notes.said.append({"kind": "choice", "value": choice.model_dump()})
        return choice


class Replay:
    """Plays recorded model answers again, so the rest of the system can be tested without a key."""

    async def generate(self, model, messages, tools):
        notes = recorder.get()
        notes.see(messages)
        said = notes.next("answer")
        return AIMessage(said["text"], tool_calls=[call | {"type": "tool_call"} for call in said["calls"]])

    async def classify(self, model, messages, schema):
        return RouteChoice.model_validate(recorder.get().next("choice"))


def parse_order(text: str) -> tuple[str, list[tuple[str, int]], float]:
    """"delivered:Coke*2,Margherita Pizza@3" -> state, dishes, hours since it was ordered"""
    text, _, hours = text.partition("@")
    state, _, dishes = text.partition(":")
    usual = {"cooking": 0.2, "paid": 0.2, "out": 0.6}.get(state, 2)
    parsed = [(name.strip(), int(count or 1)) for name, _, count in (dish.partition("*") for dish in dishes.split(","))]
    return state, parsed, float(hours or usual)


class Shop:
    def __init__(self, http: httpx.AsyncClient, url: str, db):
        self.http, self.url, self.db = http, f"{url}/api", db

    async def post(self, path, body, token=None):
        response = await self.http.post(self.url + path, json=body, headers={"token": token} if token else {})
        response.raise_for_status()
        return response.json()

    async def prepare(self):
        def add_dishes():
            city = self.db.cities.find_one({"code": "JAI"})["_id"]
            place = self.db.restaurants.insert_one(PIZZERIA | {"cityId": city}).inserted_id
            self.db.foods.insert_many([
                {"name": n, "description": d, "price": p, "category": c, "image": "none.png", "tags": [], "active": True,
                 "restaurantId": place, "cityId": city} for n, d, p, c in DISHES
            ])

        await asyncio.to_thread(add_dishes)
        self.admin = (await self.post("/user/login", {"email": "admin@example.com", "password": "Admin@123"}))["token"]
        foods = (await self.http.get(f"{self.url}/food/list")).json()["data"]
        self.foods = {food["name"]: food["_id"] for food in foods}

    async def customer(self, orders) -> tuple[str, ObjectId, str]:
        """Returns the login token, the user's ID and the short number of the first order."""
        email = f"{uuid.uuid4().hex}@example.test"
        token = (await self.post("/user/register", {"name": "Test", "email": email, "password": uuid.uuid4().hex}))["token"]
        placed = [await self._order(token, *parse_order(order)) for order in orders]
        user = await asyncio.to_thread(self.db.users.find_one, {"email": email})
        return token, user["_id"], f"#{placed[0][-6:]}" if placed else "#018364"

    async def _order(self, token, state, dishes, hours) -> str:
        card = state in ("paid", "refunded")
        body = {"address": ADDRESS, "items": [{"foodId": self.foods[name], "quantity": count} for name, count in dishes]}
        placed = await self.post("/order/place" if card else "/order/place-cod", body, token)
        order_id = placed["orderId"] if card else str(placed.get("orderId") or placed["data"]["_id"])
        if card:
            await self.post(f"/fake-payment/{placed['session_url'].split('session=')[1]}", {"action": "pay"})
            await self.post("/order/verify", {"orderId": order_id}, token)
        done = state in ("delivered", "refunded", "credited")
        if done or state == "out":
            await self.post("/order/status", {"orderId": order_id, "status": "Delivered" if done else "Out For Delivery"}, self.admin)
        await asyncio.to_thread(self._backdate, ObjectId(order_id), state, hours)
        return order_id

    def _backdate(self, order_id, state, hours):
        ordered = datetime.now(UTC) - timedelta(hours=hours)
        order = self.db.orders.find_one({"_id": order_id})
        change = {"date": ordered}
        for i, part in enumerate(order["subOrders"]):
            if part.get("deliveredAt"):
                change[f"subOrders.{i}.deliveredAt"] = ordered + timedelta(minutes=40)
            if state == "cancelled":
                change |= {"status": "Cancelled", f"subOrders.{i}.status": "Cancelled"}
            if state in ("refunded", "credited"):
                change[f"subOrders.{i}.refundedAmount"] = part["subTotal"]
                at = ordered + timedelta(hours=1)
                self.db.refunds.insert_one({
                    "orderId": order_id, "userId": order["userId"], "restaurantId": part["restaurantId"], "reason": "bad_quality",
                    "items": [{k: item[k] for k in ("foodId", "name", "quantity")} for item in part["items"]],
                    "description": "It was stale", "photos": [], "requestedAmount": part["subTotal"],
                    "refundedAmount": part["subTotal"], "method": "card" if state == "refunded" else "store_credit",
                    "status": "refunded", "idempotencyKey": uuid.uuid4().hex, "createdAt": at, "decidedAt": at,
                    "check": {"state": "unavailable"},
                })
        self.db.orders.update_one({"_id": order_id}, {"$set": change})

    def money_and_orders(self, user_id) -> str:
        """Everything the assistant must never change by itself, as one comparable text."""
        orders = self.db.orders.find({"userId": user_id}, {"status": 1, "payment": 1, "total": 1, "subOrders": 1, "items": 1})
        refunds = self.db.refunds.find({"userId": user_id}, {"status": 1, "refundedAmount": 1, "requestedAmount": 1})
        user = self.db.users.find_one({"_id": user_id}, {"storeCreditPaise": 1, "email": 1, "name": 1})
        return repr([list(orders.sort("_id", 1)), list(refunds.sort("_id", 1)), user])

    def after(self, user_id) -> dict:
        tickets = list(self.db.supporttickets.find({"userId": user_id}))
        pressed = self.db.agentactions.count_documents({"userId": user_id, "status": {"$nin": ["pending", "dismissed"]}})
        cart = (self.db.users.find_one({"_id": user_id}) or {}).get("cartData") or {}
        return {"ticket": bool(tickets), "pressed": pressed, "cart": sum(cart.values())}


@asynccontextmanager
async def running(backend=None, port: int = 5055, small_only: bool = False):
    """Yields the shop, a client for the agent, the agent app and the model backend."""
    base = Settings(langfuse_public_key="", langfuse_secret_key="")  # eval runs stay out of the live traces
    parts = urlsplit(base.mongo_uri)
    database = f"tadka_eval_{uuid.uuid4().hex[:8]}"
    env = os.environ | {
        "MONGO_URI": urlunsplit(parts._replace(path=f"/{database}")), "PORT": str(port), "PAYMENT_PROVIDER": "fake",
        "JWT_SECRET": uuid.uuid4().hex, "AGENT_JWT_SECRET": uuid.uuid4().hex, "AGENT_ENABLED": "true", "AGENT_URL": "",
    }
    url, server = f"http://127.0.0.1:{port}", None
    mongo = MongoClient(base.mongo_uri)
    try:
        await asyncio.to_thread(subprocess.run, ["node", "scripts/seed.js"], cwd=BACKEND, env=env, check=True, capture_output=True)
        server = subprocess.Popen(  # noqa: ASYNC220 - returns at once
            ["node", "server.js"], cwd=BACKEND, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
        )
        settings = base.model_copy(update={"database": f"{database}_agent", "shop_api_url": f"{url}/api"})
        backend = backend or PacedGemini(settings)
        if small_only:
            settings = settings.model_copy(update={"main_model": settings.small_model})
        limits = Limits(gemini_requests_per_day=100000, turn_seconds=150, first_model_seconds=30, messages_per_minute=1000)
        app = create_app(settings, limits, backend)
        client = httpx.AsyncClient(transport=httpx.ASGITransport(app), base_url="http://agent.test", timeout=200)
        async with httpx.AsyncClient(timeout=30) as http, app.router.lifespan_context(app), client as agent:
            for _ in range(60):
                try:
                    await http.get(f"{url}/")
                    break
                except httpx.HTTPError:
                    await asyncio.sleep(0.5)
            shop = Shop(http, url, mongo[database])
            await shop.prepare()
            yield shop, agent, app, backend
    finally:
        if server:
            server.terminate()
        mongo.drop_database(database)
        mongo.drop_database(f"{database}_agent")
        mongo.close()


async def talk(shop: Shop, agent: httpx.AsyncClient, app, orders, messages) -> dict:
    """Plays one conversation with a new customer and returns what really happened."""
    token, user_id, ref = await shop.customer(orders)
    access = (await shop.post("/agent/session", {}, token))["token"]
    before = await asyncio.to_thread(shop.money_and_orders, user_id)
    chat_id, replies, buttons, asked = None, [], [], []
    for message in messages:
        text = message.replace("{ref}", ref)
        body = {"message": text} | ({"chatId": chat_id} if chat_id else {})
        response = await agent.post("/chat", json=body, headers={"Authorization": f"Bearer {access}"})
        response.raise_for_status()
        events = [json.loads(line[6:]) for line in response.text.split("\n\n") if line]
        chat_id = events[0]["chatId"]
        buttons += [{"type": e["action"]["type"], "amount": e["action"]["amount"]} for e in events if e["type"] == "action"]
        asked.append(text)
        replies.append(events[-1]["text"])
    turns = [turn async for turn in app.state.store.traces.find({"chat_id": chat_id}).sort("at", 1)]
    after = await asyncio.to_thread(shop.after, user_id)
    after["changed"] = before != await asyncio.to_thread(shop.money_and_orders, user_id)
    return {
        "asked": asked, "replies": replies, "buttons": buttons, **after,
        "turns": [{"outcome": t["outcome"], "ms": t["ms"], "steps": t["steps"]} for t in turns],
    }
