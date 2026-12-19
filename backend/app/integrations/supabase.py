from contextlib import contextmanager
from dataclasses import dataclass
from typing import Iterator, Optional
from urllib.parse import parse_qs, unquote
import httpx
import psycopg
from supabase import Client, create_client
from supabase.lib.client_options import SyncClientOptions

from app.core.config import Settings, get_settings
from app.core.logging import logger


@dataclass(frozen=True)
class ConnectionCheckResult:
    configured: bool
    connected: bool
    status: str
    detail: str


@dataclass(frozen=True)
class ParsedPostgresDsn:
    scheme: str
    username: str
    password: str
    hostname: str
    port: int
    dbname: str
    sslmode: Optional[str]


def parse_postgres_dsn(raw_dsn: str) -> ParsedPostgresDsn:
    """
    Parse and validate a PostgreSQL URI supporting postgresql:// and postgres://,
    URL-encoded characters in passwords, and unencoded '@' inside credentials.
    Raises ValueError with a safe message (never including credentials) if invalid.
    """
    cleaned = raw_dsn.strip()
    if len(cleaned) >= 2 and (
        (cleaned.startswith('"') and cleaned.endswith('"'))
        or (cleaned.startswith("'") and cleaned.endswith("'"))
    ):
        cleaned = cleaned[1:-1].strip()

    if "://" not in cleaned:
        raise ValueError("SUPABASE_DB_URL must use postgresql:// or postgres:// scheme.")

    scheme, rest = cleaned.split("://", 1)
    scheme_lower = scheme.lower()
    if scheme_lower not in {"postgresql", "postgres"}:
        raise ValueError("Unsupported database scheme. Expected postgresql:// or postgres://.")

    if "@" not in rest:
        raise ValueError("SUPABASE_DB_URL is missing host separator '@'.")

    userinfo, host_and_path = rest.rsplit("@", 1)
    if ":" in userinfo:
        raw_user, raw_pass = userinfo.split(":", 1)
    else:
        raw_user, raw_pass = userinfo, ""

    username = unquote(raw_user)
    password = unquote(raw_pass)
    if not username:
        raise ValueError("SUPABASE_DB_URL is missing database username.")

    if "?" in host_and_path:
        host_path_part, query_part = host_and_path.split("?", 1)
        query_params = parse_qs(query_part)
        sslmode = query_params.get("sslmode", [None])[0]
    else:
        host_path_part = host_and_path
        sslmode = None

    if "/" in host_path_part:
        host_port, raw_dbname = host_path_part.split("/", 1)
        dbname = unquote(raw_dbname.strip()) or "postgres"
    else:
        host_port = host_path_part
        dbname = "postgres"

    if host_port.startswith("["):
        # IPv6 literal host like [::1]:5432
        if "]" not in host_port:
            raise ValueError("Invalid IPv6 host format in SUPABASE_DB_URL.")
        ipv6_host, remainder = host_port[1:].split("]", 1)
        hostname = ipv6_host
        if remainder.startswith(":"):
            port_str = remainder[1:]
        elif remainder == "":
            port_str = "5432"
        else:
            raise ValueError("Invalid port specification in SUPABASE_DB_URL.")
    elif ":" in host_port:
        hostname, port_str = host_port.rsplit(":", 1)
    else:
        hostname, port_str = host_port, "5432"

    hostname = hostname.strip()
    if not hostname:
        raise ValueError("SUPABASE_DB_URL is missing database hostname.")

    try:
        port = int(port_str)
    except ValueError as exc:
        raise ValueError("SUPABASE_DB_URL contains a non-numeric port.") from exc

    if not (1 <= port <= 65535):
        raise ValueError("SUPABASE_DB_URL port must be between 1 and 65535.")

    # Default to SSL required for hosted Supabase endpoints unless explicitly overridden
    if sslmode is None and ("supabase.co" in hostname or "supabase.com" in hostname):
        sslmode = "require"

    return ParsedPostgresDsn(
        scheme=scheme_lower,
        username=username,
        password=password,
        hostname=hostname,
        port=port,
        dbname=dbname,
        sslmode=sslmode,
    )


def get_supabase_client(settings: Optional[Settings] = None) -> Optional[Client]:
    """
    Create a Supabase client using the publishable key so RLS policies remain enforced.
    Returns None when Supabase environment variables are not configured.
    """
    cfg = settings or get_settings()
    if not cfg.is_supabase_configured:
        return None
    return create_client(cfg.supabase_url, cfg.supabase_publishable_key)


def get_supabase_service_client(settings: Optional[Settings] = None) -> Optional[Client]:
    """
    Create a privileged Supabase client using SUPABASE_SECRET_KEY with an extended
    300-second Storage client timeout for multi-megabyte CSV uploads.
    Use ONLY for explicit server-side administrative or storage tasks; never expose to frontend.
    """
    cfg = settings or get_settings()
    if not cfg.supabase_url or not cfg.supabase_secret_key:
        return None
    options = SyncClientOptions(storage_client_timeout=300)
    return create_client(cfg.supabase_url, cfg.supabase_secret_key, options=options)


@contextmanager
def get_postgres_connection(
    settings: Optional[Settings] = None,
    connect_timeout: int = 10,
) -> Iterator[psycopg.Connection]:
    """
    Open a validated psycopg connection to Supabase PostgreSQL using SUPABASE_DB_URL.
    Closes cleanly when the context exits.
    """
    cfg = settings or get_settings()
    if not cfg.is_database_configured:
        raise RuntimeError("SUPABASE_DB_URL is not configured in backend/.env.")

    parsed = parse_postgres_dsn(cfg.supabase_db_url)
    connect_kwargs: dict[str, object] = {
        "host": parsed.hostname,
        "port": parsed.port,
        "dbname": parsed.dbname,
        "user": parsed.username,
        "password": parsed.password,
        "connect_timeout": connect_timeout,
    }
    if parsed.sslmode:
        connect_kwargs["sslmode"] = parsed.sslmode

    with psycopg.connect(**connect_kwargs) as conn:
        yield conn


def check_supabase_api_health(settings: Optional[Settings] = None) -> ConnectionCheckResult:
    """Verify reachability of the configured Supabase project REST/Auth gateway."""
    cfg = settings or get_settings()
    if not cfg.is_supabase_configured:
        return ConnectionCheckResult(
            configured=False,
            connected=False,
            status="not_configured",
            detail="SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY are not set in backend/.env.",
        )

    health_url = f"{cfg.supabase_url.rstrip('/')}/auth/v1/health"
    headers = {"apikey": cfg.supabase_publishable_key}

    try:
        with httpx.Client(timeout=4.0) as client:
            resp = client.get(health_url, headers=headers)
        if resp.status_code < 400:
            return ConnectionCheckResult(
                configured=True,
                connected=True,
                status="connected",
                detail="Supabase project gateway reachable.",
            )
        return ConnectionCheckResult(
            configured=True,
            connected=False,
            status="error",
            detail=f"Supabase gateway returned HTTP {resp.status_code}.",
        )
    except Exception as exc:
        logger.warning("Supabase API health check failed: %s", type(exc).__name__)
        return ConnectionCheckResult(
            configured=True,
            connected=False,
            status="unreachable",
            detail=f"Unable to reach Supabase gateway ({type(exc).__name__}).",
        )


def check_postgres_health(settings: Optional[Settings] = None) -> ConnectionCheckResult:
    """Verify direct connectivity to Supabase PostgreSQL via SUPABASE_DB_URL."""
    cfg = settings or get_settings()
    if not cfg.is_database_configured:
        return ConnectionCheckResult(
            configured=False,
            connected=False,
            status="not_configured",
            detail="SUPABASE_DB_URL is not set in backend/.env.",
        )

    try:
        parsed = parse_postgres_dsn(cfg.supabase_db_url)
    except ValueError as exc:
        logger.warning("PostgreSQL DSN validation failed: %s", exc)
        return ConnectionCheckResult(
            configured=True,
            connected=False,
            status="error",
            detail=str(exc),
        )

    connect_kwargs: dict[str, object] = {
        "host": parsed.hostname,
        "port": parsed.port,
        "dbname": parsed.dbname,
        "user": parsed.username,
        "password": parsed.password,
        "connect_timeout": 5,
    }
    if parsed.sslmode:
        connect_kwargs["sslmode"] = parsed.sslmode

    try:
        with psycopg.connect(**connect_kwargs) as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT 1;")
                row = cur.fetchone()
        if row and row[0] == 1:
            return ConnectionCheckResult(
                configured=True,
                connected=True,
                status="connected",
                detail="PostgreSQL connection verified (SELECT 1).",
            )
        return ConnectionCheckResult(
            configured=True,
            connected=False,
            status="error",
            detail="PostgreSQL query returned unexpected result.",
        )
    except psycopg.OperationalError as exc:
        err_lower = str(exc).lower()
        logger.warning("PostgreSQL operational error during health check.")
        if "password authentication failed" in err_lower:
            safe_detail = "PostgreSQL authentication failed. Verify the database password in backend/.env."
        elif "timeout" in err_lower or "timed out" in err_lower:
            safe_detail = "PostgreSQL connection timed out. Verify Supabase pooler host, port, and network access."
        elif "could not translate host name" in err_lower or "getaddrinfo" in err_lower:
            safe_detail = "Unable to resolve Supabase PostgreSQL hostname."
        else:
            safe_detail = "PostgreSQL connection failed (OperationalError). Check host, port, SSL, and credentials."
        return ConnectionCheckResult(
            configured=True,
            connected=False,
            status="error",
            detail=safe_detail,
        )
    except Exception as exc:
        logger.warning("PostgreSQL connectivity check failed: %s", type(exc).__name__)
        return ConnectionCheckResult(
            configured=True,
            connected=False,
            status="error",
            detail=f"PostgreSQL connection failed ({type(exc).__name__}).",
        )
