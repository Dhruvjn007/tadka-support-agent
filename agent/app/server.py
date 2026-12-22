"""Start with: uv run uvicorn app.server:app --port 8000"""

import logging

from .config import Limits, Settings
from .main import create_app

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
logging.getLogger("httpx").setLevel(logging.WARNING)

settings = Settings()
if not settings.api_keys() or not settings.mongo_uri:
    raise SystemExit("Set GEMINI_API_KEYS (or GEMINI_API_KEY) and MONGO_URI in agent/.env")

app = create_app(settings, Limits())
