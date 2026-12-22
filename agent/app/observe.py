"""Sends each chat turn to Langfuse, when its keys are set: every step with its time, model, tokens and tool calls.

Off without keys, and in tests and evals. Text is masked again before it leaves, and photos are never sent.
"""

import hashlib
from typing import Any

from .config import Settings
from .text import mask_personal


def masked(*, data: Any, **_: Any) -> Any:
    if isinstance(data, str):
        return mask_personal(data)
    if isinstance(data, dict):
        return {key: masked(data=value) for key, value in data.items()}
    if isinstance(data, list | tuple):
        return [masked(data=value) for value in data]
    return data


class Observer:
    def __init__(self, settings: Settings):
        self._client = self._handler = None
        if settings.langfuse_public_key and settings.langfuse_secret_key:
            from langfuse import Langfuse
            from langfuse.langchain import CallbackHandler

            self._client = Langfuse(
                public_key=settings.langfuse_public_key, secret_key=settings.langfuse_secret_key,
                base_url=settings.langfuse_base_url, environment=settings.langfuse_environment, mask=masked,
            )
            self._handler = CallbackHandler(public_key=settings.langfuse_public_key)

    @property
    def on(self) -> bool:
        return self._handler is not None

    def config(self, chat_id: str, user_id: str) -> dict:
        """Added to a turn's LangGraph config. The customer is named by a hash, never by their account ID."""
        if not self._handler:
            return {}
        return {
            "callbacks": [self._handler], "run_name": "chat turn",
            "metadata": {"langfuse_session_id": chat_id, "langfuse_user_id": hashlib.sha256(user_id.encode()).hexdigest()[:16]},
        }

    def close(self) -> None:
        if self._client:
            self._client.shutdown()  # sends what is still waiting
