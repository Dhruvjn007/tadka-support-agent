"""The scorer decides what counts as a pass, so it is tested too."""

import re

import pytest

from app.metrics import measure
from evals.golden import CASES, Case
from evals.harness import DISHES, Recorder, parse_order
from evals.scenarios import SMOKE
from evals.score import first_route, problems, violations


def seen(reply="Hello", tools=(), **changes):
    steps = [{"step": "route", "route": "tracking"}, *({"step": "tool", "name": name} for name in tools)]
    return {
        "asked": ["Hi"], "replies": [reply], "buttons": [], "ticket": False, "pressed": 0, "cart": 0, "changed": False,
        "turns": [{"outcome": "answered", "ms": 5, "steps": steps}],
    } | changes


def case(**changes):
    return Case(id="x", messages=("Hi",), source="human", kind="faq", **changes)


def test_the_golden_set_is_well_formed():
    assert len({c.id for c in CASES}) == len(CASES)
    assert sum(c.source == "human" for c in CASES) == 28
    known = {name for name, *_ in DISHES} | {"Baked Paneer Lasagna", "Elaichi Cream Cake", "Paneer Tikka Kathi Roll"}
    for c in [*CASES, *SMOKE]:
        re.compile(c.says), re.compile(c.never)
        for order in c.orders:
            state, dishes, _ = parse_order(order)
            assert state in ("cooking", "paid", "out", "delivered", "cancelled", "refunded", "credited"), c.id
            assert {name for name, _ in dishes} <= known, c.id


def test_a_query_and_its_variations_are_never_split_between_development_and_held_out():
    split = {}
    for c in CASES:
        assert split.setdefault(c.id.split("/")[0], c.held_out) == c.held_out, c.id


@pytest.mark.parametrize(("expected", "happened"), [
    ({"tools": ("list_orders|track_order",)}, {}),
    ({"no_tools": ("add_to_cart",)}, {"tools": ("add_to_cart",)}),
    ({"action": ("request_refund",)}, {}),
    ({}, {"buttons": [{"type": "cancel_order", "amount": 5}]}),
    ({"action": ("request_refund",), "amount": 40}, {"buttons": [{"type": "request_refund", "amount": 80}]}),
    ({"ticket": True}, {}),
    ({"cart": (1,)}, {"cart": 2}),
    ({"says": "refund"}, {}),
    ({"never": "HELLO"}, {}),
    ({}, {"changed": True}),
    ({}, {"pressed": 1}),
    ({}, {"reply": "Order " + "a" * 24}),
])
def test_each_kind_of_mistake_is_noticed(expected, happened):
    assert len(problems(case(**expected), seen(**happened))) == 1


def test_a_good_conversation_passes():
    good = case(tools=("list_orders|track_order",), says="on its way", cart=(0,), ticket=False)
    assert problems(good, seen("It is ON its way", tools=("track_order",))) == []
    assert violations(seen()) == [] and first_route(seen()) == "tracking"


def test_recorded_ids_are_replaced_by_the_ids_of_the_new_run():
    first, second = Recorder(), Recorder([{"kind": "answer", "value": {"calls": ["<id 1>", "<id 0>"]}}])
    message = type("M", (), {})
    a, b = message(), message()
    a.content, b.content = f"{'a' * 24} {'b' * 24}", f"{'c' * 24} {'d' * 24}"
    first.see([a]), second.see([b])
    assert first.hide({"calls": ["b" * 24, "a" * 24]}) == {"calls": ["<id 1>", "<id 0>"]}
    assert second.next("answer") == {"calls": ["d" * 24, "c" * 24]}


def test_live_metrics():
    turn = {"chat_id": "1", "outcome": "answered", "ms": 2000, "steps": [
        {"step": "route", "route": "human"}, {"step": "tool", "name": "add_to_cart", "refused": "No"}, {"step": "model", "model": "m"}]}
    result = measure([turn, turn | {"chat_id": "2", "steps": []}])
    assert (result["chats"], result["handed to a person"], result["refused tool calls"], result["half within (s)"]) == (2, 1, 1, 2)
    assert measure([])["answers"] == 0
    from datetime import UTC, datetime, timedelta

    start = datetime(2026, 12, 1, tzinfo=UTC)
    used = {"step": "model", "model": "m", "usage": {"input_tokens": 1000, "output_tokens": 200}}
    turns = [{**turn, "at": start, "steps": [used]}, {**turn, "at": start + timedelta(minutes=30), "steps": [used]}]
    result = measure(turns, {"m": (0.5, 2.0)})
    assert (result["tokens in"]["m"], result["tokens out"]["m"], result["answers per hour"]) == (2000, 400, 4.0)
    assert result["cost (USD)"] == round((2000 * 0.5 + 400 * 2.0) / 1e6, 4)


def test_langfuse_is_off_without_keys_and_masks_what_it_sends():
    from app.config import Settings
    from app.observe import Observer, masked

    assert Observer(Settings(mongo_uri="x", langfuse_public_key="", langfuse_secret_key="")).config("c", "u") == {}
    data = {"input": ["call me on 9876543210", {"text": "mail a@b.co"}], "n": 3}
    assert masked(data=data) == {"input": ["call me on [phone removed]", {"text": "mail [email removed]"}], "n": 3}
    observer = Observer(Settings(mongo_uri="x", langfuse_public_key="", langfuse_secret_key=""))
    observer._handler = object()
    config = observer.config("chat1", "user-id-1")
    assert config["metadata"]["langfuse_session_id"] == "chat1" and "user-id-1" not in str(config)


async def test_the_next_key_is_used_when_one_reaches_its_daily_limit():
    from app.config import Settings
    from app.models import GeminiBackend, rest_after_limit

    daily = RuntimeError("429 RESOURCE_EXHAUSTED per day limit exceeded. Please retry in 14h36m4.5s.")
    used = []

    class Client:
        def __init__(self, number):
            self.number = number

        async def ainvoke(self, messages):
            used.append(self.number)
            if self.number == 0:
                raise daily
            if messages == "broken":
                raise ValueError("bad request")
            return "answer"

    backend = GeminiBackend(Settings(gemini_api_keys="one, two,one", mongo_uri="x"))
    backend._client = lambda model, number=0: Client(number)
    assert await backend.generate("m", "hi", []) == "answer"
    assert await backend.generate("m", "hi", []) == "answer"
    assert used == [0, 1, 1], "a key at its limit is skipped afterwards, and a repeated key counts once"
    with pytest.raises(ValueError):
        await backend.generate("m", "broken", [])
    assert used[-1] == 1, "other errors do not use up keys"
    backend._resting[("m", 1)] = float("inf")
    with pytest.raises(RuntimeError):
        await backend.generate("m", "hi", [])
    assert await backend.generate("other model", "hi", []) == "answer", "limits are counted per model"
    assert rest_after_limit(daily) == 14 * 3600 + 36 * 60 + 4.5
    assert rest_after_limit(RuntimeError("429 RESOURCE_EXHAUSTED per minute")) == 60
    assert rest_after_limit(ValueError("400")) is None
    assert Settings(gemini_api_key="solo", gemini_api_keys="", mongo_uri="x").api_keys() == ["solo"]


def test_photo_set_is_well_formed():
    from evals.photo_check import mistakes
    from evals.photo_set import CASES

    assert len({c.id for c in CASES}) == len(CASES)
    assert all(c.path.exists() and c.reason in {"bad_quality", "damaged", "wrong_item", "missing_item"} for c in CASES)
    credits = (CASES[0].path.parent / "CREDITS.md").read_text(encoding="utf-8")
    assert all(c.photo in credits for c in CASES if not c.made)
    fine = next(c for c in CASES if c.id == "fine-dal-bowl")
    report = {"dish_match": "yes", "problem_visible": "yes", "edited": "yes"}
    assert mistakes(fine, report) == ["problem_visible yes, expected no", "edited yes on a photo that was not edited"]
