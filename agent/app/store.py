"""Chats, counters and traces, in the agent's own database."""

import uuid
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

from pymongo import AsyncMongoClient, ReturnDocument
from pymongo.errors import DuplicateKeyError

PACIFIC = ZoneInfo("America/Los_Angeles")  # Google resets daily limits at midnight there


def now() -> datetime:
    return datetime.now(UTC)


class Store:
    def __init__(self, client: AsyncMongoClient, database: str):
        db = client[database]
        self.chats = db["chats"]
        self.counters = db["counters"]
        self.traces = db["traces"]

    async def prepare(self) -> None:
        await self.counters.create_index("expires", expireAfterSeconds=0)
        await self.traces.create_index("at", expireAfterSeconds=30 * 24 * 3600)
        await self.traces.create_index("chat_id")

    async def count(self, name: str, lifetime: timedelta) -> int:
        """Adds one and returns the new total. Atomic, so parallel requests cannot slip through."""
        for _ in range(2):
            try:
                row = await self.counters.find_one_and_update(
                    {"_id": name},
                    {"$inc": {"n": 1}, "$setOnInsert": {"expires": now() + lifetime}},
                    upsert=True,
                    return_document=ReturnDocument.AFTER,
                )
                return row["n"]
            except DuplicateKeyError:
                continue  # two first requests at the same moment; the second try finds the row
        raise RuntimeError("Could not update a counter")

    async def count_message(self, user_id: str) -> tuple[int, int]:
        at = now()
        minute = await self.count(f"minute:{user_id}:{at:%Y%m%d%H%M}", timedelta(minutes=2))
        day = await self.count(f"day:{user_id}:{at:%Y%m%d}", timedelta(days=2))
        return minute, day

    @staticmethod
    def _model_day() -> str:
        return f"gemini:{datetime.now(PACIFIC):%Y%m%d}"

    async def count_model_call(self) -> int:
        return await self.count(self._model_day(), timedelta(days=2))

    async def model_calls_today(self) -> int:
        row = await self.counters.find_one({"_id": self._model_day()})
        return row["n"] if row else 0

    async def create_chat(self, user_id: str) -> str:
        chat_id = uuid.uuid4().hex
        await self.chats.insert_one(
            {"_id": chat_id, "user_id": user_id, "turns": 0, "locked_until": now(), "created": now()}
        )
        return chat_id

    async def get_chat(self, chat_id: str, user_id: str) -> dict | None:
        return await self.chats.find_one({"_id": chat_id, "user_id": user_id})

    async def lock_chat(self, chat_id: str, seconds: float, counts: bool = True) -> bool:
        """Takes the chat for one message. The lock runs out by itself if the server stops."""
        result = await self.chats.update_one(
            {"_id": chat_id, "locked_until": {"$lte": now()}},
            {"$set": {"locked_until": now() + timedelta(seconds=seconds)}, "$inc": {"turns": 1 if counts else 0}},
        )
        return result.modified_count == 1

    async def unlock_chat(self, chat_id: str) -> None:
        await self.chats.update_one({"_id": chat_id}, {"$set": {"locked_until": now()}})

    async def save_trace(self, trace: dict) -> None:
        await self.traces.insert_one(trace)
