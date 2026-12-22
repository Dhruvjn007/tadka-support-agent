import base64

from app.text import neutral

PHOTO = base64.b64encode(b"\xff\xd8\xff a small picture").decode()
BODY = {"reason": "bad_quality", "description": "Mould on it. Call 9876543210", "dishes": ["Paneer Roll"], "photos": [PHOTO]}


def ask(chat, body=BODY, secret="photo-secret", **options):
    return chat.http.post("/photo-check", json=body, headers={"Authorization": f"Bearer {secret}"}, **options)


async def test_describes_photos_with_the_main_model(start):
    async with start("Green mould on a roll.") as chat:
        report = (await ask(chat)).json()
        assert (report["description"], report["problem_visible"], report["model"]) == ("Green mould on a roll.", "yes", "gemini-4-helium")
        text, image = chat.model.inputs[0][1].content
        assert image == {"type": "image", "base64": PHOTO, "mime_type": "image/jpeg"}
        assert "Paneer Roll" in text["text"] and "9876543210" not in text["text"]


async def test_only_the_shop_can_ask(start):
    async with start("A roll.") as chat:
        for secret in ("", "wrong", chat.user):
            assert (await ask(chat, secret=secret)).status_code == 401
        assert chat.model.inputs == []


async def test_bad_requests_never_reach_the_model(start):
    async with start("A roll.", photo_request_bytes=1000) as chat:
        assert (await ask(chat, BODY | {"photos": ["A" * 2000]})).status_code == 413
        for change in ({"photos": []}, {"photos": [PHOTO] * 4}, {"photos": ["not base64!"]}, {"dishes": None}):
            assert (await ask(chat, BODY | change)).status_code == 400, change
        assert chat.model.inputs == []


async def test_the_other_model_stands_in_and_a_full_failure_is_reported(start):
    async with start(RuntimeError("503"), "A roll.") as chat:
        assert (await ask(chat)).json()["model"] == "gemini-3.5-flash-lite"
    async with start(RuntimeError("503"), last_model_retry_seconds=0) as chat:
        assert (await ask(chat)).status_code == 503


async def test_accusing_words_are_dropped(start):
    async with start("This looks like a fake photo.") as chat:
        assert (await ask(chat)).json()["description"] == ""
    assert neutral("A roll with a lot of cheese lies on a plate.") != ""
    assert len(neutral("Long. " * 200)) == 300
