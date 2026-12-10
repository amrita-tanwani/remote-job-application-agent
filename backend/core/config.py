
from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


# Values shipped in .env.example; never valid in a running deployment.
PLACEHOLDER_SECRETS = {
    "change-me-to-a-long-random-string-of-at-least-32-chars",
}


class Settings(BaseSettings):

    # ------------------------------------------------------------------
    # LLM configuration (DeepInfra, OpenAI-compatible endpoint)
    # ------------------------------------------------------------------
    API_KEY: str
    MODEL_NAME: str = "deepseek-ai/DeepSeek-V4.1-Flash"
    API_BASE_URL: str = "https://api.deepinfra.com/v1/openai"

    LLM_TEMPERATURE: float = 0.2
    LLM_TIMEOUT_SECONDS: float = Field(default=60, gt=0)
    LLM_MAX_RETRIES: int = Field(default=2, ge=0)
    # Total time the matching step may spend on LLM scoring; jobs not
    # scored by then keep their heuristic score.
    MATCHING_LLM_BUDGET_SECONDS: float = Field(default=180, gt=0)

    # ------------------------------------------------------------------
    # Authentication
    # ------------------------------------------------------------------
    JWT_SECRET_KEY: str = Field(min_length=32)
    JWT_ALGORITHM: str = "HS256"

    ACCESS_TOKEN_EXPIRE_MINUTES: int = Field(default=15, gt=0)
    REFRESH_TOKEN_EXPIRE_DAYS: int = Field(default=7, gt=0)

    # Browser extension: pairing code and apply session lifetimes.
    EXTENSION_PAIRING_CODE_MINUTES: int = Field(default=10, gt=0)
    APPLY_SESSION_MINUTES: int = Field(default=30, gt=0)

    # Encrypts stored secrets (mail passwords). A Fernet key; when unset a
    # key is derived from JWT_SECRET_KEY (changing that then means users
    # re-enter their mail password).
    SECRETS_ENCRYPTION_KEY: str | None = None
    SMTP_TIMEOUT_SECONDS: float = Field(default=20, gt=0)
    # Allow SMTP servers on private/loopback addresses (local testing only).
    SMTP_ALLOW_PRIVATE_HOSTS: bool = False

    # "Connect Gmail": sends through the Gmail API over HTTPS (works where
    # outbound SMTP ports are blocked, e.g. Railway Trial/Hobby). A Google
    # Cloud OAuth client of type "Web application"; the redirect URI is the
    # frontend's /api/mail/google/callback and must be registered there.
    # Leave unset to offer SMTP only.
    GOOGLE_OAUTH_CLIENT_ID: str | None = None
    GOOGLE_OAUTH_CLIENT_SECRET: str | None = None
    GOOGLE_OAUTH_REDIRECT_URI: str | None = None

    # Per-account lockout after repeated wrong passwords (any IP).
    LOGIN_MAX_FAILURES: int = Field(default=5, gt=0)
    LOGIN_FAILURE_WINDOW_MINUTES: int = Field(default=15, gt=0)

    @field_validator("JWT_SECRET_KEY")
    @classmethod
    def _reject_placeholder_secret(cls, value: str) -> str:
        lowered = value.lower()
        if value in PLACEHOLDER_SECRETS or "change-me" in lowered or "changeme" in lowered:
            raise ValueError(
                "JWT_SECRET_KEY is still the example value. Generate one with: "
                "python -c \"import secrets; print(secrets.token_urlsafe(48))\""
            )
        if len(set(value)) < 8:
            raise ValueError("JWT_SECRET_KEY is too repetitive to be a real secret.")
        return value

    # ------------------------------------------------------------------
    # Storage
    # ------------------------------------------------------------------
    DATABASE_URL: str = "sqlite:///./job_agent.db"
    CHECKPOINT_DB_PATH: str = "./checkpoints.db"
    CHROMA_PATH: str = "./chroma_db"
    UPLOAD_DIR: str = "uploads/resumes"
    # Refuse to start when the database is behind the code's migrations.
    CHECK_MIGRATIONS: bool = True

    # ------------------------------------------------------------------
    # API
    # ------------------------------------------------------------------
    CORS_ORIGINS: str = "http://localhost:3000,http://127.0.0.1:3000"
    RATE_LIMIT_ENABLED: bool = True
    # Behind the Next.js server (BFF) or a load balancer, key rate limits on
    # the first X-Forwarded-For address. Only enable when the API is not
    # reachable directly, or clients could spoof the header.
    TRUST_PROXY_HEADERS: bool = False
    # When the API must be public (e.g. Railway behind a Vercel frontend):
    # a long random secret that only the Next.js server sends, in the
    # X-Relay-Proxy header. Every other request is refused (health checks
    # excepted), and X-Forwarded-For is then trusted for rate limits.
    PROXY_SECRET: str | None = None

    @field_validator("PROXY_SECRET")
    @classmethod
    def _proxy_secret_strength(cls, value: str | None) -> str | None:
        if value is not None and value.strip() == "":
            return None
        if value is not None and (len(value) < 32 or len(set(value)) < 8):
            raise ValueError(
                "PROXY_SECRET must be a long random string (32+ characters). Generate one with: "
                "python -c \"import secrets; print(secrets.token_urlsafe(48))\""
            )
        return value

    # ------------------------------------------------------------------
    # Agent behaviour
    # ------------------------------------------------------------------
    APPROVAL_EXPIRY_HOURS: int = Field(default=24, gt=0)

    # A run still "running" after this long is marked failed.
    RUN_TIMEOUT_MINUTES: int = Field(default=30, gt=0)
    # How often the background sweep expires approvals and stale runs.
    MAINTENANCE_INTERVAL_SECONDS: int = Field(default=60, ge=5)

    # How many ranked matches to keep per discovery run.
    MATCH_TOP_N: int = Field(default=20, gt=0)

    # How many of the best heuristic matches get an LLM rationale/score.
    LLM_RATIONALE_TOP_N: int = Field(default=10, ge=0)

    # Used for remote-eligibility checks when the resume has no country.
    DEFAULT_CANDIDATE_COUNTRY: str | None = None

    # Descriptive User-Agent sent to job boards (PRD: respect source terms).
    JOB_SOURCE_USER_AGENT: str = (
        "AI-Remote-Job-Application-Agent/1.0 (personal job search assistant)"
    )
    JOB_SOURCE_CACHE_MINUTES: int = Field(default=60, ge=0)

    # Optional company boards, comma separated (e.g. "gitlab,stripe").
    GREENHOUSE_BOARDS: str = ""
    LEVER_SITES: str = ""
    # Sources not searched and hidden from matches, comma separated.
    # RemoteOK asks applicants for a paid plan before they can apply.
    DISABLED_JOB_SOURCES: str = "remoteok"

    @property
    def disabled_job_sources(self) -> set[str]:
        return {s.strip().lower() for s in self.DISABLED_JOB_SOURCES.split(",") if s.strip()}

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore"
    )

    @property
    def cors_origins(self) -> list[str]:
        return [
            origin.strip()
            for origin in self.CORS_ORIGINS.split(",")
            if origin.strip()
        ]


settings = Settings()
