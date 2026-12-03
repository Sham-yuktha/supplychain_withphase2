"""
Phase 2 — Neo4j connection helper
==================================
The app lifespan initializes app.database.neo4j's driver, but
app.graph.connection.get_connection_manager() keeps its own singleton whose
driver is only created by an explicit connect() call. Phase 2 ensures that
singleton is connected before any graph work (TPKE, RCA, evidence queries),
which also lets the Phase 1 cycle steps (graph-update, RCA, TPKE) use the
live graph instead of their offline fallbacks.
"""

from __future__ import annotations

import logging

logger = logging.getLogger(__name__)


async def connected_manager():
    """Return the graph connection manager, connecting it if needed."""
    from app.graph.connection import get_connection_manager
    conn = get_connection_manager()
    if getattr(conn, "_driver", None) is None:
        try:
            await conn.connect()
            logger.info("[Phase2] Neo4j connection manager connected")
        except Exception as e:
            logger.warning(f"[Phase2] Neo4j connect failed: {e}")
    return conn
