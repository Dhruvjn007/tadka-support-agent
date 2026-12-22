"""How the assistant did lately: uv run python -m app.metrics [days]. Traces are kept for 30 days."""

import sys
from collections import Counter
from datetime import UTC, datetime, timedelta

from pymongo import MongoClient

from .config import Settings


def measure(turns: list[dict], prices: dict[str, tuple[float, float]] | None = None) -> dict:
    steps = [step for turn in turns for step in turn["steps"]]
    tools = [step for step in steps if step["step"] == "tool"]
    routes = [step["route"] for step in steps if step["step"] == "route"]
    chats = {turn["chat_id"] for turn in turns}
    handed = {
        turn["chat_id"] for turn in turns for step in turn["steps"]
        if step.get("route") in ("human", "danger", "support") or step.get("name") == "escalate_to_human"
    }
    times = sorted(turn["ms"] for turn in turns)
    calls = [step for step in steps if step["step"] == "model"]
    tokens_in, tokens_out, cost = Counter(), Counter(), 0.0
    for step in calls:
        usage = step.get("usage") or {}
        tokens_in[step["model"]] += usage.get("input_tokens", 0)
        tokens_out[step["model"]] += usage.get("output_tokens", 0)
    for model, (price_in, price_out) in (prices or {}).items():
        cost += (tokens_in[model] * price_in + tokens_out[model] * price_out) / 1_000_000
    moments = [turn["at"] for turn in turns if turn.get("at")]
    span = (max(moments) - min(moments)).total_seconds() / 3600 if len(moments) > 1 else 0
    return {
        "chats": len(chats), "answers": len(turns), "outcomes": Counter(turn["outcome"] for turn in turns),
        "handed to a person": len(handed), "topics": Counter(routes),
        "models": Counter(step["model"] for step in steps if step["step"] == "model"),
        "refused tool calls": sum(bool(step.get("refused")) for step in tools), "tool calls": len(tools),
        "answers stopped by the check": sum(step["step"] == "check" for step in steps),
        "blocked messages": sum(step["step"] == "guard" for step in steps),
        "half within (s)": times[len(times) // 2] / 1000 if times else 0,
        "95% within (s)": times[int(len(times) * 0.95)] / 1000 if times else 0,
        "answers per hour": round(len(turns) / span, 1) if span else len(turns),
        "tokens in": tokens_in, "tokens out": tokens_out, "cost (USD)": round(cost, 4),
    }


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    settings = Settings()
    days = int(sys.argv[1]) if len(sys.argv) > 1 else 7
    since = datetime.now(UTC) - timedelta(days=days)
    with MongoClient(settings.mongo_uri) as mongo:
        found = list(mongo[settings.database]["traces"].find({"at": {"$gte": since}}))
    print(f"Last {days} days")
    for name, value in measure(found, settings.prices()).items():
        print(f"  {name:<30} {', '.join(f'{k} {n}' for k, n in value.most_common()) if isinstance(value, Counter) else value}")
