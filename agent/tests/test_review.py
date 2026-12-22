import asyncio

from .conftest import FakeModel
from .test_agent import LIST, REFUND

DECISION = {"id": "refund-1", "from": "restaurant", "text": "The restaurant approved your refund of ₹149."}
STAFF = {"id": "reply-1", "from": "support", "text": "Hi, which dish was it?"}


async def history(chat, user=None):
    response = await chat.http.get(f"/chat/{chat.id}", headers={"Authorization": f"Bearer {user or chat.user}"})
    return response.json().get("messages", [])


async def test_a_decision_appears_in_a_waiting_chat_once(start):
    async with start(LIST, "It is being cooked.") as chat:
        await chat.say("Where is my order?")
        chat.shop.updates = [DECISION]
        for messages in await asyncio.gather(history(chat), history(chat), history(chat)):
            assert [m["from"] for m in messages][:2] == ["customer", "assistant"]
        messages = await history(chat)
        assert [(m["from"], m["text"]) for m in messages[2:]] == [("restaurant", DECISION["text"])]
        assert messages[2]["id"] == "refund-1"
        assert await history(chat, user="someone-else") == []


async def test_the_chat_goes_on_from_the_decision(start):
    async with start(LIST, "It is being cooked.", LIST, "It was approved by the restaurant.") as chat:
        await chat.say("Where is my order?")
        chat.shop.updates = [DECISION]
        await chat.say("Where is my order?")
        assert chat.shown("update") == [DECISION | {"type": "update"}]
        assert DECISION["text"] in [m.text for m in chat.model.inputs[-1]], "the assistant knows about it"
        await chat.say("Where is my order?")
        assert chat.shown("update") == []
        assert sum(m["id"] == "refund-1" for m in await history(chat)) == 1


async def test_an_answer_to_staff_goes_to_staff(start):
    async with start(LIST, "It is being cooked.") as chat:
        await chat.say("Where is my order?")
        chat.shop.updates = [STAFF]
        await history(chat)
        calls = len(chat.model.inputs)
        assert "our team" in await chat.say("The paneer roll")
        sent = [body for _, path, body in chat.shop.calls if path == "/escalate"]
        assert sent[0]["summary"] == "The paneer roll"
        assert [line["from"] for line in sent[0]["transcript"]] == ["customer", "assistant", "support", "customer"]
        assert (len(chat.model.inputs), chat.model.routed) == (calls, 0), "no model needed"
        await chat.say("Where is my order?")
        assert chat.shop.count("/escalate") == 1, "the next message is for the assistant again"


async def test_a_message_written_before_the_staff_reply_was_seen_is_not_sent_to_staff(start):
    async with start(LIST, "It is being cooked.") as chat:
        await chat.say("Where is my order?")
        chat.shop.updates = [STAFF]
        await chat.say("Where is my order?")
        assert chat.shown("update")[0]["from"] == "support"
        assert chat.shop.count("/escalate") == 0


async def test_updates_never_break_a_chat(start):
    async with start(LIST, "It is being cooked.") as chat:
        chat.shop.fail["/updates"] = [500] * 20
        assert await chat.say("Where is my order?") == "It is being cooked."
        assert len(await history(chat)) == 2


async def test_a_long_chat_does_not_repeat_old_decisions(start):
    script = [LIST, "It is being cooked.", "Summary of the chat.", *(["Yes. " * 60] * 12)]
    async with start(model=FakeModel(*script, route="faq"), input_tokens=1500) as chat:
        chat.shop.updates = [DECISION]
        await chat.say("Where is my order?")
        for i in range(6):
            await chat.say(f"Question {i}: " + "how does delivery work? " * 12)
            assert chat.shown("update") == []


async def test_the_owner_gets_a_short_summary(start):
    name, args = REFUND
    call = (name, args | {"chat_summary": "Says the roll was cold on arrival."})
    async with start(model=FakeModel(LIST, call, "Press the button.", route="refund")) as chat:
        await chat.say("My roll was cold")
        sent = next(body for _, path, body in chat.shop.calls if path == "/propose/refund")
        assert (sent["chatId"], sent["chatSummary"]) == (chat.id, "Says the roll was cold on arrival.")
