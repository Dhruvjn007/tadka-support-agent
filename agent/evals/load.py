"""How many customers can chat at once? uv run python -m evals.load [chats] [seconds the fake model takes]

Uses the real shop API, database and agent, but a fake model, so it costs no Gemini requests.
"""

import asyncio
import sys
import time
from collections import Counter

from langchain_core.messages import AIMessage, HumanMessage, ToolMessage

from app.models import RouteChoice

from .harness import running, talk

MESSAGES = ["how long does my order still take", "ok and what is in it", "thanks, is it paid"]


class FakeModel:
    def __init__(self, seconds: float):
        self.seconds = seconds

    async def generate(self, model, messages, tools):
        await asyncio.sleep(self.seconds)
        since = messages[max(i for i, m in enumerate(messages) if isinstance(m, HumanMessage)):]
        if any(isinstance(m, ToolMessage) for m in since):
            return AIMessage("Your order is being prepared.")
        return AIMessage("", tool_calls=[{"name": "list_orders", "args": {}, "id": "1"}])

    async def classify(self, model, messages, schema):
        await asyncio.sleep(self.seconds)
        return RouteChoice(route="tracking", confidence=1)


async def main(chats: int, seconds: float):
    async with running(FakeModel(seconds), port=5057) as (shop, agent, app, _):
        started = time.monotonic()
        results = await asyncio.gather(
            *(talk(shop, agent, app, ("cooking:Coke",), MESSAGES) for _ in range(chats)), return_exceptions=True
        )
        total = time.monotonic() - started
    good = [r for r in results if isinstance(r, dict)]
    turns = [turn for r in good for turn in r["turns"]]
    times = sorted(turn["ms"] / 1000 for turn in turns)
    outcomes = Counter(turn["outcome"] for turn in turns) + Counter(type(r).__name__ for r in results if not isinstance(r, dict))
    print(f"{chats} chats at once, {len(MESSAGES)} messages each; the fake model takes {3 * seconds:.1f} s of every answer")
    print(f"Outcomes: {dict(outcomes)}")
    if times:
        print(f"Answer time: half within {times[len(times) // 2]:.1f} s, 95% within {times[int(len(times) * 0.95)]:.1f} s")
    print(f"{len(turns) / total:.1f} answers per second, {total:.0f} s in total")


if __name__ == "__main__":
    asyncio.run(main(int(sys.argv[1]) if len(sys.argv) > 1 else 25, float(sys.argv[2]) if len(sys.argv) > 2 else 1))
