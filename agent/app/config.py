from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    gemini_api_key: str = ""
    # Several keys, separated by commas, each from its own project. A key is used after the one before it reaches a limit.
    gemini_api_keys: str = ""
    main_model: str = "gemini-4-helium"  # refunds and complex requests
    small_model: str = "gemini-3.5-flash-lite"  # everything else, routing and summaries
    mongo_uri: str = ""
    database: str = "tadka_agent"
    shop_api_url: str = "http://localhost:5000/api"
    allowed_origins: str = "http://localhost:5173"
    photo_check_secret: str = ""  # shared with the shop API; empty switches photo checks off
    # Langfuse, for traces, times, tokens and cost. Empty keys switch it off.
    langfuse_public_key: str = ""
    langfuse_secret_key: str = ""
    langfuse_base_url: str = "https://cloud.langfuse.com"
    langfuse_environment: str = "development"
    # US dollars per million tokens, for the cost in app.metrics. 0 on the free tier.
    main_model_input_price: float = 0
    main_model_output_price: float = 0
    small_model_input_price: float = 0
    small_model_output_price: float = 0

    def prices(self) -> dict[str, tuple[float, float]]:
        return {
            self.main_model: (self.main_model_input_price, self.main_model_output_price),
            self.small_model: (self.small_model_input_price, self.small_model_output_price),
        }

    def api_keys(self) -> list[str]:
        keys = [key.strip() for key in self.gemini_api_keys.split(",") if key.strip()]
        return list(dict.fromkeys(keys or ([self.gemini_api_key] if self.gemini_api_key else [])))


class Limits(BaseSettings):
    """Every limit in one place. Override with e.g. LIMIT_MESSAGES_PER_DAY=100."""

    model_config = SettingsConfigDict(env_file=".env", env_prefix="LIMIT_", extra="ignore")

    messages_per_minute: int = 10
    messages_per_day: int = 50
    message_chars: int = 1000
    turns_per_chat: int = 30
    input_tokens: int = 8000
    reply_tokens: int = 400
    model_calls_per_turn: int = 8
    tool_calls_per_turn: int = 10
    same_tool_call: int = 2
    route_changes: int = 2
    clarifying_questions: int = 2
    tool_seconds: float = 10
    turn_seconds: float = 45
    read_retries: int = 2
    # One project's free daily request limit, shown in Google AI Studio. Counted once for each key.
    gemini_requests_per_day: int = 500
    new_chats_until: float = 0.8  # share of the daily requests after which no new chat starts
    first_model_seconds: float = 8  # after this the fallback model answers instead
    photo_seconds: float = 20  # nobody waits for a photo check, so it may take longer
    model_rest_seconds: float = 60  # how long a failed model is skipped when there is another one
    last_model_retry_seconds: float = 2  # wait before the one retry when there is no other model
    breaker_failures: int = 5
    breaker_seconds: float = 60
    photo_request_bytes: int = 6_000_000  # up to 3 small copies made by the shop API
    # The customer's own files (3 of 5 MB each) go from the browser to the shop API, which cleans them first.
