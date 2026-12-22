"""The HTTP side: who is asking, the limits before a model is used, and the live stream."""

import asyncio
import base64
import hmac
import json
import logging
import time
from contextlib import asynccontextmanager

import httpx
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, StreamingResponse
from langchain_core.messages import AIMessage, HumanMessage, SystemMessage
from langgraph.checkpoint.mongodb import MongoDBSaver
from pydantic import Base64Bytes, BaseModel, Field, ValidationError
from pymongo import AsyncMongoClient, MongoClient

from . import prompts
from .config import Limits, Settings
from .graph import Context, build_graph, is_shown, sender
from .models import Backend, GeminiBackend, Models, ModelUnavailable
from .observe import Observer
from .shop import Shop, ShopError
from .store import Store, now
from .text import mask_personal, neutral

log = logging.getLogger("agent")


class ChatRequest(BaseModel):
    message: str = Field(max_length=20000)
    chatId: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")


class PhotoRequest(BaseModel):
    reason: str = Field(max_length=30)
    description: str = Field(max_length=1000)
    dishes: list[str] = Field(max_length=50)
    photos: list[Base64Bytes] = Field(min_length=1, max_length=3)


def photo_messages(body: PhotoRequest) -> list:
    """What the model is asked about a refund request's photos. The photo evals use it too."""
    facts = {"dishes": body.dishes, "reason": body.reason, "customer_wrote": mask_personal(body.description)}
    images = [{"type": "image", "base64": base64.b64encode(photo).decode(), "mime_type": "image/jpeg"} for photo in body.photos]
    return [SystemMessage(prompts.PHOTO), HumanMessage([{"type": "text", "text": json.dumps(facts, ensure_ascii=False)}, *images])]


def create_app(settings: Settings, limits: Limits, backend: Backend | None = None, shop_transport=None) -> FastAPI:
    keys = max(1, len(settings.api_keys()))
    limits = limits.model_copy(update={"gemini_requests_per_day": limits.gemini_requests_per_day * keys})

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        client = AsyncMongoClient(settings.mongo_uri, tz_aware=True, serverSelectionTimeoutMS=20000)
        saver_client = MongoClient(settings.mongo_uri, serverSelectionTimeoutMS=20000)
        app.state.store = Store(client, settings.database)
        await app.state.store.prepare()
        app.state.models = Models(backend or GeminiBackend(settings), settings, limits, app.state.store)
        saver = await asyncio.to_thread(MongoDBSaver, saver_client, settings.database)
        app.state.graph = build_graph(saver)
        app.state.observer = Observer(settings)
        async with httpx.AsyncClient(
            base_url=settings.shop_api_url.rstrip("/") + "/", timeout=limits.tool_seconds, transport=shop_transport
        ) as http:
            app.state.http = http
            yield
        app.state.observer.close()
        await client.close()
        saver_client.close()

    app = FastAPI(title="Tadka assistant", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[origin.strip() for origin in settings.allowed_origins.split(",")],
        allow_methods=["GET", "POST"],
        allow_headers=["Authorization", "Content-Type"],
    )

    @app.exception_handler(HTTPException)
    async def show_error(_request: Request, error: HTTPException):
        return JSONResponse({"message": error.detail}, status_code=error.status_code)

    async def identify(authorization: str) -> tuple[Shop, str]:
        """The shop API checks the token. This service has no way to make or change one."""
        shop = Shop(app.state.http, authorization.removeprefix("Bearer ").strip(), limits.read_retries)
        try:
            return shop, (await shop.read("/me"))["id"]
        except ShopError as error:
            raise HTTPException(error.status if error.status in (401, 403) else 503, str(error)) from error

    async def new_updates(shop: Shop, chat_id: str) -> tuple[list[AIMessage], list[str]]:
        """What people decided or wrote that is not in the chat yet, and the IDs of everything seen after that."""
        try:
            updates = await shop.read("/updates", chatId=chat_id)
        except ShopError as error:
            log.warning("No updates for a chat: %s", error)
            return [], []
        state = await app.state.graph.aget_state({"configurable": {"thread_id": chat_id}})
        seen = state.values.get("seen_updates", [])
        fresh = [u for u in updates if u["id"] not in seen]
        return [AIMessage(u["text"], id=u["id"], name=u["from"]) for u in fresh], [*seen, *(u["id"] for u in fresh)]

    async def add_updates(shop: Shop, chat_id: str) -> None:
        """Puts decisions into a chat that is waiting. While a message is being answered, that turn does it."""
        store: Store = app.state.store
        if not (await new_updates(shop, chat_id))[0] or not await store.lock_chat(chat_id, 15, counts=False):
            return
        try:
            messages, seen = await new_updates(shop, chat_id)  # again, now that nobody else can change the chat
            if messages:
                await app.state.graph.aupdate_state(
                    {"configurable": {"thread_id": chat_id}}, {"messages": messages, "seen_updates": seen}, as_node="check"
                )
        finally:
            await store.unlock_chat(chat_id)

    @app.get("/health")
    async def health():
        return {"ok": True}

    @app.get("/chat/{chat_id}")
    async def history(chat_id: str, authorization: str = Header(default="")):
        shop, user_id = await identify(authorization)
        if not await app.state.store.get_chat(chat_id, user_id):
            raise HTTPException(404, "Chat not found")
        await add_updates(shop, chat_id)
        state = await app.state.graph.aget_state({"configurable": {"thread_id": chat_id}})
        return {
            "messages": [
                {"id": m.id, "from": sender(m), "text": m.text}
                for m in state.values.get("messages", [])
                if isinstance(m, HumanMessage) or is_shown(m)
            ]
        }

    @app.post("/chat")
    async def chat(body: ChatRequest, authorization: str = Header(default="")):
        store: Store = app.state.store
        shop, user_id = await identify(authorization)

        minute, day = await store.count_message(user_id)
        if minute > limits.messages_per_minute:
            raise HTTPException(429, "You are sending messages very quickly. Please wait a minute.")
        if day > limits.messages_per_day:
            raise HTTPException(429, "You have reached today's message limit. Please use Support in My Orders.")
        text = body.message.strip()
        if not text:
            raise HTTPException(400, "Please write a message.")
        if len(text) > limits.message_chars:
            raise HTTPException(400, f"Please keep your message under {limits.message_chars} characters.")

        chat_id = body.chatId
        if chat_id:
            found = await store.get_chat(chat_id, user_id)
            if not found:
                raise HTTPException(404, "Chat not found")
            if found["turns"] >= limits.turns_per_chat:
                raise HTTPException(409, "This chat has become very long. Please start a new one.")
        else:
            if await store.model_calls_today() >= limits.gemini_requests_per_day * limits.new_chats_until:
                raise HTTPException(503, "The assistant is very busy today. Please use Support in My Orders.")
            chat_id = await store.create_chat(user_id)
        if not await store.lock_chat(chat_id, limits.turn_seconds + 15):
            raise HTTPException(409, "Please wait for the answer to your last message.")

        return StreamingResponse(
            run_turn(shop, user_id, chat_id, mask_personal(text)),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
        )

    @app.post("/photo-check")
    async def photo_check(request: Request, authorization: str = Header(default="")):
        """Only for the shop API. The secret and the size are checked before the photos are read."""
        secret = settings.photo_check_secret
        if not secret or not hmac.compare_digest(authorization.encode(), f"Bearer {secret}".encode()):
            raise HTTPException(401, "Not allowed")
        raw = b""
        async for chunk in request.stream():
            raw += chunk
            if len(raw) > limits.photo_request_bytes:
                raise HTTPException(413, "The photos are too large")
        try:
            body = PhotoRequest.model_validate_json(raw)
        except ValidationError as error:
            raise HTTPException(400, "Invalid request") from error

        try:
            report, model = await app.state.models.look(photo_messages(body))
        except ModelUnavailable as error:
            raise HTTPException(503, "The photos could not be checked now") from error
        return report.model_dump() | {"description": neutral(report.description), "model": model}

    async def run_turn(shop: Shop, user_id: str, chat_id: str, text: str):
        def event(data: dict) -> str:
            return f"data: {json.dumps(data, ensure_ascii=False)}\n\n"

        store: Store = app.state.store
        context = Context(shop=shop, models=app.state.models, limits=limits, chat_id=chat_id)
        started, outcome, reply = time.monotonic(), "answered", None
        config = {"configurable": {"thread_id": chat_id}, "recursion_limit": 60} | app.state.observer.config(chat_id, user_id)
        try:
            yield event({"type": "chat", "chatId": chat_id})
            try:
                async with asyncio.timeout(limits.turn_seconds):
                    updates, seen = await new_updates(shop, chat_id)
                    for update in updates:
                        yield event({"type": "update", "id": update.id, "from": update.name, "text": update.text})
                    context.has_new_updates = bool(updates)
                    news = {"messages": [*updates, HumanMessage(text)]} | ({"seen_updates": seen} if updates else {})
                    # Saved once at the end, so an unfinished turn leaves nothing half done behind.
                    async for mode, data in app.state.graph.astream(
                        news, config, context=context,
                        stream_mode=["custom", "values"], durability="exit",
                    ):
                        if mode == "custom":
                            yield event(data)
                        elif isinstance(data["messages"][-1], AIMessage):
                            reply = data["messages"][-1].text
            except TimeoutError:
                outcome, reply = "too slow", prompts.TOO_SLOW
            except ModelUnavailable as error:
                log.warning("Model unavailable: %s", error)
                outcome, reply = "model unavailable", prompts.UNAVAILABLE
            except Exception:
                log.exception("Turn failed")
                outcome, reply = "error", prompts.UNAVAILABLE
            yield event({"type": "reply", "text": reply})
        finally:
            # Also runs when the customer closes the page halfway.
            await asyncio.shield(finish(store, chat_id, {
                "chat_id": chat_id, "user_id": user_id, "at": now(), "message": text, "reply": reply,
                "outcome": outcome, "ms": round((time.monotonic() - started) * 1000), "steps": context.trace,
            }))

    async def finish(store: Store, chat_id: str, trace: dict):
        await store.unlock_chat(chat_id)
        try:
            await store.save_trace(trace)
        except Exception:
            log.exception("Trace was not saved")

    return app
