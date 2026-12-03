"""
Isolated conftest for Phase 2 unit tests.

These tests are pure (no database, no Neo4j, no trained models).
We deliberately do NOT import app.main here so that the full
FastAPI + SQLAlchemy startup is never triggered in CI.

The root tests/conftest.py imports app.main which calls create_async_engine
with pool_size/max_overflow — those kwargs are invalid with asyncpg NullPool
and cause a TypeError on SQLAlchemy 2.x.  By placing this conftest here,
pytest uses THIS file for the phase2 subtree and never loads the root one.
"""
# No fixtures needed — the phase2 tests only use built-in
# pytest fixtures (tmp_path, monkeypatch) plus their own inline helpers.
