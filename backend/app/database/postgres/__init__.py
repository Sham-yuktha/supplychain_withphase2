"""
AMASCI PostgreSQL Database Engine
===================================
Async SQLAlchemy engine, session factory, and dependency injection.
"""

import logging
from collections.abc import AsyncGenerator

from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.pool import NullPool

from app.core.config import get_settings

logger = logging.getLogger(__name__)
settings = get_settings()

_is_testing = settings.app_env == "testing"

# NullPool does not accept pool_size / max_overflow — only pass them for non-test envs
_engine_kwargs: dict = {
    "echo": settings.debug,
    "pool_pre_ping": True,
}
if _is_testing:
    _engine_kwargs["poolclass"] = NullPool
else:
    _engine_kwargs["pool_size"] = 20
    _engine_kwargs["max_overflow"] = 10

# Create async engine
engine = create_async_engine(settings.database_url, **_engine_kwargs)

# Session factory
async_session_factory = async_sessionmaker(
    engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autocommit=False,
    autoflush=False,
)


async def get_db_session() -> AsyncGenerator[AsyncSession, None]:
    """Dependency injection for database sessions. Yields None when DB is offline."""
    try:
        async with async_session_factory() as session:
            yield session
    except Exception as e:
        logger.warning(f"PostgreSQL unavailable, yielding null session: {e}")
        yield None  # type: ignore[misc]


async def init_db() -> None:
    """Initialize database connection on startup."""
    logger.info("Initializing PostgreSQL connection...")
    try:
        async with engine.begin() as conn:
            await conn.run_sync(lambda c: None)  # Test connection
        logger.info("PostgreSQL connection established successfully")
    except Exception as e:
        logger.critical(f"Failed to connect to PostgreSQL: {e}")
        logger.warning("Application will start without PostgreSQL. Database endpoints will return errors.")


async def close_db() -> None:
    """Close database connections on shutdown."""
    logger.info("Closing PostgreSQL connections...")
    await engine.dispose()
    logger.info("PostgreSQL connections closed")
