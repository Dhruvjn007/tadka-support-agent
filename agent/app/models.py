"""The language models behind one interface, with a daily count, a fallback and a circuit breaker."""

import asyncio
import logging
import re
import time
from typing import Literal, Protocol

from langchain_core.messages import AIMessage, BaseMessage
from pydantic import BaseModel, Field

from .config import Limits, Settings
from .store import Store

log = logging.getLogger("agent")

Route = Literal["ordering", "tracking", "refund", "faq", "human", "out_of_scope", "other_customer"]


class RouteChoice(BaseModel):
    """Where a customer's message should go."""

    route: Route
    confidence: float = Field(ge=0, le=1, description="How sure you are, from 0 to 1")
    complex: bool = Field(default=False, description="True if it needs careful reasoning")


Answer = Literal["yes", "no", "unsure"]


class PhotoReport(BaseModel):
    """What can be seen in the photos of a refund request."""

    description: str = Field(description="What the photos show, in one or two plain sentences")
    shows_food: bool = Field(description="True if any photo shows food, its packaging or a spill")
    dish_match: Answer = Field(description="Could the food be the dish in the request?")
    problem_visible: Answer = Field(description="Can the reported problem be seen?")
    edited: Answer = Field(description="Are there clear signs that a photo was altered?")
    of_a_screen: Answer = Field(description="Is it a screenshot, or a photo of a screen or a printed picture?")
    confidence: float = Field(ge=0, le=1, description="How sure you are of these answers, from 0 to 1")


class ModelUnavailable(Exception):
    pass


class Backend(Protocol):
    async def generate(self, model: str, messages: list[BaseMessage], tools: list) -> AIMessage: ...

    async def classify(self, model: str, messages: list[BaseMessage], schema: type[BaseModel]) -> BaseModel: ...


RETRY = re.compile(r"retry in (?:(\d+)h)?(?:(\d+)m)?(?:([\d.]+)s)?", re.IGNORECASE)


def rest_after_limit(error: Exception) -> float | None:
    """Seconds to leave a key alone after it reached a limit, or None if the error was something else."""
    text = str(error)
    if "RESOURCE_EXHAUSTED" not in text and "429" not in text:
        return None
    match = RETRY.search(text)
    if match and any(match.groups()):
        hours, minutes, seconds = (float(part or 0) for part in match.groups())
        return hours * 3600 + minutes * 60 + seconds
    return 3600.0 if "per day" in text.lower() or "perday" in text.lower() else 60.0


class GeminiBackend:
    def __init__(self, settings: Settings):
        self._settings = settings
        self._keys = settings.api_keys()
        self._clients = {}
        self._resting = {}  # (model, key number) -> until when it is skipped

    async def _with_a_key(self, model: str, use):
        """Uses the first key that has not reached a limit for this model."""
        last = None
        for number in range(len(self._keys)):
            if time.monotonic() < self._resting.get((model, number), 0):
                continue
            try:
                return await use(self._client(model, number))
            except Exception as error:
                rest = rest_after_limit(error)
                if rest is None:
                    raise
                self._resting[(model, number)] = time.monotonic() + rest
                log.info("Key %d reached a limit for %s; resting %.0f s", number + 1, model, rest)
                last = error
        raise last or RuntimeError(f"Every key has reached its limit for {model}")

    def _client(self, model: str, number: int = 0):
        from langchain_google_genai import ChatGoogleGenerativeAI

        if (model, number) not in self._clients:
            self._clients[model, number] = ChatGoogleGenerativeAI(
                model=model,
                google_api_key=self._keys[number],
                # Includes the model's own thinking. The reply itself is cut to the reply limit later.
                max_output_tokens=2048,
                timeout=20,
                max_retries=1,
                thinking_level="low" if model == self._settings.main_model else None,
            )
        return self._clients[model, number]

    async def generate(self, model, messages, tools):
        return await self._with_a_key(model, lambda client: (client.bind_tools(tools) if tools else client).ainvoke(messages))

    async def classify(self, model, messages, schema):
        choice = await self._with_a_key(model, lambda client: client.with_structured_output(schema).ainvoke(messages))
        if choice is None:
            raise ValueError("The model gave no answer")
        return choice


class Models:
    def __init__(self, backend: Backend, settings: Settings, limits: Limits, store: Store):
        self._backend = backend
        self._limits = limits
        self._store = store
        self.main = settings.main_model
        self.small = settings.small_model
        self._failures = 0
        self._open_until = 0.0
        self._resting = {}  # model -> until when it is skipped

    async def _try(self, call, model: str, *args):
        if await self._store.count_model_call() > self._limits.gemini_requests_per_day:
            raise ModelUnavailable("The daily request limit is used up")
        result = await call(model, *args)
        self._failures = 0
        return result

    async def _run(self, call, models: list[str], *args, seconds: float | None = None):
        if time.monotonic() < self._open_until:
            raise ModelUnavailable("Waiting after repeated failures")
        def ready_at(model: str) -> float:
            return self._resting.get(model, 0)

        awake = [m for m in models if time.monotonic() >= ready_at(m)] or [min(models, key=ready_at)]
        # Then one more try, because "too busy" errors are usually over in a moment.
        for attempt in range(len(awake) + 1):
            if attempt < len(awake):
                model = awake[attempt]
            else:
                await asyncio.sleep(self._limits.last_model_retry_seconds)
                model = min(models, key=ready_at)
            has_backup = attempt < len(awake) - 1
            try:
                async with asyncio.timeout((seconds or self._limits.first_model_seconds) if has_backup else None):
                    return await self._try(call, model, *args), model
            except ModelUnavailable:
                raise
            except Exception as error:  # noqa: BLE001 - any provider failure is handled the same way
                self._failures += 1
                used_up = "per day" in str(error)  # no point in asking again every minute
                rest = max(3600, self._limits.model_rest_seconds) if used_up else self._limits.model_rest_seconds
                self._resting[model] = time.monotonic() + rest
                log.warning("%s failed: %s %s", model, type(error).__name__, str(error)[:700])
                if self._failures >= self._limits.breaker_failures:
                    self._open_until = time.monotonic() + self._limits.breaker_seconds
                    self._failures = 0
                    break
        raise ModelUnavailable("The model is not answering")

    async def answer(self, messages, tools, is_complex: bool) -> tuple[AIMessage, str]:
        """Returns the answer and the name of the model that gave it. The other model stands in if one fails."""
        order = [self.main, self.small] if is_complex else [self.small, self.main]
        return await self._run(self._backend.generate, order, messages, tools)

    async def summarise(self, messages) -> AIMessage:
        return (await self._run(self._backend.generate, [self.small, self.main], messages, []))[0]

    async def route(self, messages) -> RouteChoice:
        return (await self._run(self._backend.classify, [self.small, self.main], messages, RouteChoice))[0]

    async def look(self, messages) -> tuple[PhotoReport, str]:
        """Describes photos. Returns the report and the name of the model that wrote it."""
        return await self._run(
            self._backend.classify, [self.main, self.small], messages, PhotoReport, seconds=self._limits.photo_seconds
        )
