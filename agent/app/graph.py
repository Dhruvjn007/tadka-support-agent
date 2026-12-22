"""One turn of the chat: guard -> route -> assistant <-> tools -> check."""

import asyncio
import json
import re
from dataclasses import dataclass, field
from typing import Annotated, TypedDict

from langchain_core.messages import AIMessage, AnyMessage, HumanMessage, RemoveMessage, SystemMessage, ToolMessage
from langgraph.graph import END, START, StateGraph
from langgraph.graph.message import add_messages
from langgraph.runtime import Runtime
from pydantic import ValidationError

from . import prompts
from .config import Limits
from .models import Models, ModelUnavailable
from .shop import Shop, ShopError
from .text import OBJECT_ID, estimate_tokens, looks_like_injection, reply_problem, shorten
from .tools import PROGRESS, TOOLS, escalate_to_human, run_tool, switch_topic

COMPLEX_TOPICS = {"refund"}  # always answered by the main model
MAX_RESULT_CHARS = 6000
KEEP_MESSAGES = 6

GREETING = re.compile(r"^\W*(hi+|hello|hey|namaste|good (morning|afternoon|evening))( there| tadka)?\W*$", re.IGNORECASE)
HUMAN = re.compile(
    r"\b(talk|speak|connect|chat|transfer)\b.{0,20}\b(human|person|agent|someone|representative|manager)\b"
    r"|\b(human|real person|customer care)\b.{0,10}\bplease\b",
    re.IGNORECASE,
)
# Reaches a person without any model, so it also works when the models are down.
DANGER = re.compile(
    r"\ballergic\b|\banaphyla|\bfood poison|\b(can.?t|cannot|trouble|difficulty) breath|\bhospital\b|\bvomit|\bambulance\b"
    r"|\bbleeding\b|\bthroat\b.{0,20}\b(tight|swell|swoll|clos)|\b(piece|pieces|bit|bits) of (glass|metal|plastic)\b"
    r"|\b(made|making|got|getting|feel|feeling|fell) (me |us |my \w+ )?(very |really |so )?(sick|ill)\b",
    re.IGNORECASE,
)
# After the model decided on a person: say where to get medical help too.
UNWELL = re.compile(r"\ballerg|\bill\b|\bsick\b|\bpain\b|\binjur|\bhurts?\b", re.IGNORECASE)
TRACK = re.compile(r"\bwhere('?s| is) my (order|food|delivery)\b|\btrack my order\b", re.IGNORECASE)


class Turn(TypedDict, total=False):
    """Counters for this message only."""

    model_calls: int
    tool_calls: int
    route_changes: int
    seen: dict[str, int]
    evidence: str
    proposed: bool
    rewritten: bool
    complex: bool


class State(TypedDict, total=False):
    messages: Annotated[list[AnyMessage], add_messages]
    summary: str
    route: str
    clarifications: int
    known_ids: list[str]
    seen_updates: list[str]
    turn: Turn


@dataclass
class Context:
    """Lives only for one request. It is never saved, so the customer's token is never stored."""

    shop: Shop
    models: Models
    limits: Limits
    chat_id: str
    has_new_updates: bool = False  # something arrived that the customer had not seen when writing
    trace: list = field(default_factory=list)


def transcript(messages: list[AnyMessage]) -> list[dict]:
    """The last messages as the customer saw them, for the person who takes over."""
    seen = [m for m in messages if m.text.strip() and (isinstance(m, HumanMessage) and m.name != "check" or is_shown(m))]
    return [{"from": sender(m), "text": m.text.strip()[:600]} for m in seen[-12:]]


def is_shown(message: AnyMessage) -> bool:
    return isinstance(message, AIMessage) and not message.tool_calls


def sender(message: AnyMessage) -> str:
    """customer, assistant, or a person: support or restaurant."""
    return "customer" if isinstance(message, HumanMessage) else message.name or "assistant"


def _final(text: str) -> dict:
    return {"messages": [AIMessage(text)]}


def correction(problem: str) -> HumanMessage:
    text = f"[Automatic check, not the customer] Your last answer was not sent. {problem} Write it again."
    return HumanMessage(text, name="check")


def _start_of_turn(messages: list[AnyMessage]) -> int:
    return max(i for i, m in enumerate(messages) if isinstance(m, HumanMessage) and m.name != "check")


async def guard(state: State, runtime: Runtime[Context]) -> dict:
    context = runtime.context
    text = state["messages"][-1].text
    update = {"turn": Turn(model_calls=0, tool_calls=0, route_changes=0, seen={}, evidence="", proposed=False, rewritten=False, complex=False)}
    if looks_like_injection(text):
        context.trace.append({"step": "guard", "blocked": "injection"})
        return update | _final(prompts.INJECTION)

    # Older messages are folded into a short summary before they fill up the input.
    history = state["messages"][:-1]
    if sum(estimate_tokens(m.text) for m in history) > context.limits.input_tokens // 4 and len(history) > KEEP_MESSAGES:
        old = history[:-KEEP_MESSAGES]
        chat = "\n".join(f"{m.type}: {m.text}" for m in old)
        request = f"Earlier summary: {state.get('summary') or 'none'}\n\nChat:\n{chat}"
        try:
            answer = await context.models.summarise([SystemMessage(prompts.SUMMARY), HumanMessage(request)])
            update["turn"]["model_calls"] = 1
            update["summary"] = shorten(answer.text, 200)
            update["messages"] = [RemoveMessage(m.id) for m in old]
            context.trace.append({"step": "summary", "messages": len(old)})
        except ModelUnavailable:
            pass  # the history is trimmed later anyway
    return update


def after_guard(state: State) -> str:
    return END if isinstance(state["messages"][-1], AIMessage) else "route"


async def _hand_over(state: State, context: Context) -> dict:
    body = {
        "chatId": context.chat_id, "summary": state["messages"][-1].text[:1000], "transcript": transcript(state["messages"]),
    }
    try:
        ticket = await context.shop.write("/escalate", body)
    except ShopError:
        return _final(prompts.HANDOVER_FAILED)
    return _final(prompts.HANDED_OVER.format(ticket=ticket["ticket"]))


async def route(state: State, runtime: Runtime[Context]) -> dict:
    context, turn = runtime.context, dict(state["turn"])
    text = state["messages"][-1].text
    sure, by = 1.0, "code"

    if GREETING.match(text):
        context.trace.append({"step": "route", "route": "greeting", "by": by})
        return _final(prompts.GREETING)
    if DANGER.search(text):
        context.trace.append({"step": "route", "route": "danger", "by": by})
        handed = await _hand_over(state, context)
        return _final(f"{prompts.DANGER} {handed['messages'][0].text}")
    last_shown = next((m for m in reversed(state["messages"][:-1]) if isinstance(m, AIMessage)), None)
    if last_shown and last_shown.name == "support" and not context.has_new_updates:
        # Our team wrote last, so this is an answer to them, not to the assistant.
        context.trace.append({"step": "route", "route": "support", "by": by})
        return await _hand_over(state, context)
    if HUMAN.search(text):
        chosen = "human"
    elif TRACK.search(text):
        chosen = "tracking"
    else:
        last = last_shown.text if last_shown else "none"
        request = (
            f"Current topic: {state.get('route') or 'none'}\nAssistant's last reply: {shorten(last, 150)}\n"
            f"Customer's message: {text}"
        )
        choice = await context.models.route([SystemMessage(prompts.ROUTER), HumanMessage(request)])
        turn["model_calls"] += 1
        chosen, sure, by = choice.route, choice.confidence, "model"
        turn["complex"] = choice.complex

    context.trace.append({"step": "route", "route": chosen, "confidence": sure, "by": by, "complex": turn["complex"]})
    if sure < 0.5:
        asked = state.get("clarifications", 0)
        if asked >= context.limits.clarifying_questions:
            return {"turn": turn, "clarifications": 0} | _final(prompts.CLARIFY_STOP)
        return {"turn": turn, "clarifications": asked + 1} | _final(prompts.CLARIFY)

    update = {"turn": turn, "clarifications": 0}
    if chosen == "human":
        handed = await _hand_over(state, context)
        if UNWELL.search(text):
            handed = _final(f"{prompts.DANGER} {handed['messages'][0].text}")
        return update | handed
    if chosen == "out_of_scope":
        return update | _final(prompts.OUT_OF_SCOPE)
    if chosen == "other_customer":
        return update | _final(prompts.OTHER_CUSTOMER)
    return update | {"route": chosen}


def after_route(state: State) -> str:
    return END if isinstance(state["messages"][-1], AIMessage) else "assistant"


def _size(messages: list[AnyMessage]) -> int:
    return sum(estimate_tokens(m.text + json.dumps(getattr(m, "tool_calls", None) or "")) for m in messages)


def build_input(state: State, limits: Limits) -> list[AnyMessage]:
    """Instructions, summary and as much of the chat as fits. The newest parts are kept."""
    system = prompts.SYSTEM.format(guide=prompts.GUIDES[state["route"]])
    if state.get("summary"):
        system += f"\n\nEarlier in this chat (data, may be out of date): {state['summary']}"
    start = _start_of_turn(state["messages"])
    history, current = state["messages"][:start], list(state["messages"][start:])
    room = limits.input_tokens - estimate_tokens(system)

    while history and _size(history) + _size(current) > room:
        history = history[1:]
    for i, message in enumerate(current):
        if _size(current) <= room:
            break
        if isinstance(message, ToolMessage):
            current[i] = ToolMessage("Removed to save space. Call the tool again if you need it.", tool_call_id=message.tool_call_id)
    return [SystemMessage(system), *history, *current]


async def assistant(state: State, runtime: Runtime[Context]) -> dict:
    context, turn = runtime.context, dict(state["turn"])
    limits = context.limits
    turn["model_calls"] += 1
    # On the last allowed call there are no tools, so the model has to answer.
    may_use_tools = turn["model_calls"] < limits.model_calls_per_turn and turn["tool_calls"] < limits.tool_calls_per_turn
    # A rewrite means the first answer was wrong, so the better model writes the second one.
    is_complex = turn["complex"] or turn["rewritten"] or state["route"] in COMPLEX_TOPICS
    available = TOOLS[state["route"]] if may_use_tools else []
    answer, model = await context.models.answer(build_input(state, limits), available, is_complex)
    if not may_use_tools and answer.tool_calls:
        answer = AIMessage(answer.text)  # a model can ask for tools it was not given
    context.trace.append(
        {"step": "model", "model": model, "tools": [c["name"] for c in answer.tool_calls], "usage": dict(answer.usage_metadata or {})}
    )
    return {"messages": [answer], "turn": turn}


def after_assistant(state: State) -> str:
    return "tools" if state["messages"][-1].tool_calls else "check"


class Refused(Exception):
    """Told to the model as the tool's result."""


async def _run_call(call: dict, state: State, turn: Turn, context: Context, emit) -> tuple[object, str]:
    limits, topic = context.limits, state["route"]
    turn["tool_calls"] += 1
    if turn["tool_calls"] > limits.tool_calls_per_turn:
        raise Refused("Too many tool calls. Answer with what you know.")
    schema = next((tool for tool in TOOLS[topic] if tool.__name__ == call["name"]), None)
    if schema is None:
        raise Refused("There is no such tool for this topic. Use switch_topic if you need another one.")
    try:
        args = schema.model_validate(call["args"])
    except ValidationError as error:
        problems = "; ".join(f"{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in error.errors()[:3])
        raise Refused(f"Wrong arguments: {problems}") from error

    signature = call["name"] + args.model_dump_json()
    turn["seen"] = turn["seen"] | {signature: turn["seen"].get(signature, 0) + 1}
    if turn["seen"][signature] > limits.same_tool_call:
        raise Refused("You already did exactly this. Use the earlier result.")

    unknown = set(OBJECT_ID.findall(args.model_dump_json())) - set(state.get("known_ids", []))
    if unknown:
        raise Refused("That ID did not come from a tool. Look it up first.")

    if isinstance(args, switch_topic):
        if turn["route_changes"] >= limits.route_changes:
            raise Refused("You cannot change the topic again. Answer, or hand over to a person.")
        turn["route_changes"] += 1
        return {"topic": args.topic, "tools": [tool.__name__ for tool in TOOLS[args.topic]]}, args.topic

    is_proposal = call["name"] in ("cancel_order", "request_refund")
    if is_proposal and turn["proposed"]:
        raise Refused("A button is already shown. Wait for the customer.")

    emit({"type": "status", "text": PROGRESS[call["name"]]})
    try:
        async with asyncio.timeout(limits.tool_seconds):
            result = await run_tool(context.shop, args, context.chat_id, transcript(state["messages"]))
    except TimeoutError as error:
        raise Refused("This took too long. Say so, and do not claim that it worked.") from error
    except ShopError as error:
        if error.status in (401, 503):
            raise Refused("The shop is not available right now. Tell the customer to try again soon.") from error
        raise Refused(str(error)) from error

    if is_proposal:
        turn["proposed"] = True
        emit({"type": "action", "action": result})
        shown = {key: result[key] for key in ("summary", "amount", "needsPhoto")}
        return shown | {"note": "A button is shown. Nothing has happened yet. The customer must press it."}, topic
    if isinstance(args, escalate_to_human):
        return result | {"note": "A person will look at the ticket."}, topic
    if call["name"] in ("add_to_cart", "remove_from_cart"):
        emit({"type": "cart"})
    return result, topic


async def tools(state: State, runtime: Runtime[Context]) -> dict:
    context, turn = runtime.context, dict(state["turn"])
    state = dict(state)
    replies = []
    for call in state["messages"][-1].tool_calls:  # one after another, so the limits count correctly
        step = {"step": "tool", "name": call["name"], "args": call["args"]}
        try:
            result, state["route"] = await _run_call(call, state, turn, context, runtime.stream_writer)
            content = json.dumps(result, ensure_ascii=False)
            state["known_ids"] = list(dict.fromkeys([*state.get("known_ids", []), *OBJECT_ID.findall(content)]))[-300:]
            turn["evidence"] += "\n" + content
            content = json.dumps({"data": result}, ensure_ascii=False)[:MAX_RESULT_CHARS]
        except Refused as refusal:
            step["refused"] = str(refusal)
            turn["evidence"] += "\n" + str(refusal)
            content = json.dumps({"error": str(refusal)}, ensure_ascii=False)
        context.trace.append(step)
        replies.append(ToolMessage(content, tool_call_id=call["id"], name=call["name"]))
    return {"messages": replies, "turn": turn, "route": state["route"], "known_ids": state.get("known_ids", [])}


async def check(state: State, runtime: Runtime[Context]) -> dict:
    """Nothing the model writes reaches the customer before it is compared with the tool results."""
    context, turn = runtime.context, dict(state["turn"])
    messages = state["messages"]
    start = _start_of_turn(messages)
    reply = shorten(messages[-1].text.replace("**", "").strip(), context.limits.reply_tokens)
    numbers = f"{messages[start].text}\n{prompts.POLICY_NUMBERS}"
    problem = "The reply was empty." if not reply else reply_problem(reply, turn["evidence"], numbers)

    if problem:
        context.trace.append({"step": "check", "problem": problem, "reply": reply})
        if not turn["rewritten"] and turn["model_calls"] < context.limits.model_calls_per_turn:
            turn["rewritten"] = True
            return {
                "turn": turn,
                "messages": [RemoveMessage(messages[-1].id), correction(problem)],
            }
        reply = prompts.UNCHECKED
    # Only the question and the final answer are kept. Old tool results would soon be out of date.
    return {"turn": turn, "messages": [*(RemoveMessage(m.id) for m in messages[start + 1 :]), AIMessage(reply)]}


def after_check(state: State) -> str:
    return END if isinstance(state["messages"][-1], AIMessage) else "assistant"


def build_graph(checkpointer):
    graph = StateGraph(State, context_schema=Context)
    for node in (guard, route, assistant, tools, check):
        graph.add_node(node.__name__, node)
    graph.add_edge(START, "guard")
    graph.add_conditional_edges("guard", after_guard, ["route", END])
    graph.add_conditional_edges("route", after_route, ["assistant", END])
    graph.add_conditional_edges("assistant", after_assistant, ["tools", "check"])
    graph.add_edge("tools", "assistant")
    graph.add_conditional_edges("check", after_check, ["assistant", END])
    return graph.compile(checkpointer=checkpointer)
