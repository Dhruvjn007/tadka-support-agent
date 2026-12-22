"""Shows what happened in a chat: uv run python -m app.trace [chat id]. Without an ID, lists the latest turns."""

import json
import sys

from pymongo import MongoClient

from .config import Settings

if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    settings = Settings()
    traces = MongoClient(settings.mongo_uri)[settings.database]["traces"]
    if len(sys.argv) > 1:
        for turn in traces.find({"chat_id": sys.argv[1]}).sort("at", 1):
            print(f"\n[{turn['at']:%d %b %H:%M:%S}] {turn['outcome']}, {turn['ms']} ms\n  Customer: {turn['message']}")
            for step in turn["steps"]:
                print("   ", json.dumps(step, ensure_ascii=False, default=str))
            print(f"  Assistant: {turn['reply']}")
    else:
        for turn in traces.find().sort("at", -1).limit(20):
            print(f"{turn['chat_id']}  {turn['at']:%d %b %H:%M}  {turn['outcome']:<18} {turn['message'][:60]}")
