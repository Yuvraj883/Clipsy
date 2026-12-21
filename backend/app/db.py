from __future__ import annotations

from collections.abc import Generator
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from sqlalchemy import create_engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import get_config


class Base(DeclarativeBase):
    pass


def normalize_database_url(raw: str) -> str:
    """Convert Prisma/libpq postgres URLs into SQLAlchemy psycopg v3 URLs."""
    if not raw:
        return "sqlite:///./cleepsy_dev.db"
    url = raw.strip()
    if url.startswith("postgres://"):
        url = "postgresql+psycopg://" + url[len("postgres://") :]
    elif url.startswith("postgresql://"):
        url = "postgresql+psycopg://" + url[len("postgresql://") :]

    # Strip Prisma-only query parameters like `schema=public` that psycopg rejects.
    parts = urlsplit(url)
    if parts.query:
        filtered = [(k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True) if k not in {"schema", "pgbouncer", "connection_limit"}]
        url = urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(filtered), parts.fragment))
    return url


_config = get_config()
_db_url = normalize_database_url(_config.database_url)
_connect_args = {"check_same_thread": False} if _db_url.startswith("sqlite") else {}

engine = create_engine(
    _db_url,
    pool_pre_ping=True,
    future=True,
    connect_args=_connect_args,
)

SessionLocal = sessionmaker(bind=engine, autocommit=False, autoflush=False, expire_on_commit=False)


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def init_db() -> None:
    """Create missing tables for fresh local databases (safe no-op when Prisma already migrated)."""
    from app import models  # noqa: F401

    Base.metadata.create_all(bind=engine)

