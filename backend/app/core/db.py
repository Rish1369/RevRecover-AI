"""
Async SQLAlchemy engine + session factory.

Supports both PostgreSQL (with Row-Level Security via `SET LOCAL app.current_merchant_id`)
and zero-config SQLite (`sqlite+aiosqlite`) for local prototype demos.
"""

from contextlib import asynccontextmanager
from typing import AsyncGenerator
import uuid

from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase
from sqlalchemy import text
from sqlalchemy.pool import NullPool

from app.core.settings import get_settings

settings = get_settings()


def is_sqlite(url: str | None = None) -> bool:
    """Return True when the configured database URL uses SQLite."""
    target = url or settings.DATABASE_URL
    return target.startswith("sqlite")


if is_sqlite():
    engine = create_async_engine(
        settings.DATABASE_URL,
        echo=False,
        connect_args={"check_same_thread": False},
    )
else:
    engine = create_async_engine(
        settings.DATABASE_URL,
        echo=False,
        poolclass=NullPool,
    )

AsyncSessionLocal = async_sessionmaker(
    engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autoflush=False,
)


class Base(DeclarativeBase):
    """Shared declarative base for all ORM models."""
    pass


async def set_rls_context(session: AsyncSession, merchant_id: uuid.UUID | None) -> None:
    """Apply PostgreSQL RLS session variable; no-op on SQLite."""
    if not merchant_id or is_sqlite():
        return
    # SET is DDL — PostgreSQL does not support bind params here.
    # UUIDs are safe to interpolate (only hex + hyphens).
    await session.execute(
        text(f"SET LOCAL app.current_merchant_id = '{merchant_id}'")
    )


async def get_db(merchant_id: uuid.UUID | None = None) -> AsyncGenerator[AsyncSession, None]:
    """
    FastAPI dependency that yields a scoped AsyncSession.

    If `merchant_id` is supplied on PostgreSQL, the RLS session variable is set.
    """
    async with AsyncSessionLocal() as session:
        await set_rls_context(session, merchant_id)
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise
        finally:
            await session.close()


@asynccontextmanager
async def get_db_session(merchant_id: uuid.UUID | None = None) -> AsyncGenerator[AsyncSession, None]:
    """
    Context-manager version for use outside FastAPI dependency injection.
    """
    async with AsyncSessionLocal() as session:
        await set_rls_context(session, merchant_id)
        try:
            yield session
            await session.commit()
        except Exception:
            await session.rollback()
            raise
        finally:
            await session.close()
