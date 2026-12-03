"""
Phase 2 — Monthly processing pipeline (background)
===================================================
Drives the full Phase 1 cycle for an uploaded month, in the background:

    Step 2  save actuals            Step 5  root cause analysis
    Step 3  compare pred/actual     Step 6  TPKE graph evolution
    Step 4  knowledge graph update  Step 7  retrain + agent scores
    Step 8  close the period        Step 1' forecast the NEXT month

Plus the RWDAA agent-performance update after Step 7.

The user only sees friendly stage labels and success/failure — the
TPKE / RWDAA / GCRCE machinery runs invisibly inside these stages.

Status is persisted to <data_dir>/phase2/processing.json so the UI can poll
GET /api/v2/manager/processing-status.
"""

from __future__ import annotations

import asyncio
import io
import json
import logging
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import UploadFile

logger = logging.getLogger(__name__)

# (step_key, friendly label, async callable factory)
STAGE_LABELS: list[tuple[str, str]] = [
    ("save", "Saving monthly data"),
    ("compare", "Comparing predictions with actuals"),
    ("graph", "Updating supply chain knowledge"),
    ("causes", "Analyzing root causes"),
    ("patterns", "Learning recurring patterns"),
    ("retrain", "Retraining prediction models"),
    ("close", "Closing the month"),
    ("next_forecast", "Preparing next month's forecast"),
]

_running: dict[str, Any] | None = None      # in-flight marker
_lock = asyncio.Lock()
_STALE_SECONDS = 45 * 60                    # retrain can take a while


def _data_dir() -> Path:
    from app.core.config import get_settings
    p = Path(get_settings().model_dir).parent / "phase2"
    p.mkdir(parents=True, exist_ok=True)
    return p


def _status_path() -> Path:
    return _data_dir() / "processing.json"


def _load_status() -> dict | None:
    p = _status_path()
    if p.exists():
        try:
            return json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            return None
    return None


def _save_status(status: dict) -> None:
    _status_path().write_text(json.dumps(status, indent=2, default=str), encoding="utf-8")


def get_status() -> dict[str, Any]:
    """Current processing status for the UI. Marks stale runs failed."""
    global _running
    status = _running or _load_status()
    if not status:
        return {"active": False, "stages": [], "done": True}
    if status.get("active"):
        started = status.get("started_at")
        try:
            age = (datetime.now(timezone.utc) - datetime.fromisoformat(started)).total_seconds()
            if age > _STALE_SECONDS:
                status["active"] = False
                status["failed"] = True
                status["error"] = "Processing timed out. Please contact support or retry."
                _save_status(status)
                _running = None
        except Exception:
            pass
    return status


def is_processing() -> bool:
    s = get_status()
    return bool(s.get("active"))


async def start_monthly_processing(period: str, raw: bytes, filename: str) -> dict:
    """
    Launch the full monthly workflow in the background. Returns immediately
    with the initial status. Raises RuntimeError if already processing.
    """
    global _running
    async with _lock:
        if is_processing():
            current = get_status()
            raise RuntimeError(
                f"Monthly data for {current.get('period', 'another month')} is still "
                "being processed. Please wait for it to finish."
            )

        stages = [
            {"key": key, "label": label, "status": "pending"}
            for key, label in STAGE_LABELS
        ]
        status = {
            "period": period,
            "filename": filename,
            "active": True,
            "failed": False,
            "done": False,
            "started_at": datetime.now(timezone.utc).isoformat(),
            "current_stage": stages[0]["label"],
            "stages": stages,
            "result": None,
        }
        _running = status
        _save_status(status)

        task = asyncio.create_task(
            _run_pipeline(period, raw, filename), name=f"phase2-cycle-{period}"
        )
        # keep a reference so the task isn't garbage collected
        _BACKGROUND_TASKS.add(task)
        task.add_done_callback(_BACKGROUND_TASKS.discard)
        return status


_BACKGROUND_TASKS: set[asyncio.Task] = set()


def _set_stage(status: dict, key: str, state: str, detail: Any = None, error: str | None = None) -> None:
    for st in status["stages"]:
        if st["key"] == key:
            st["status"] = state
            if detail is not None:
                st["detail"] = detail
            if error:
                st["error"] = error
    running = next((s for s in status["stages"] if s["status"] == "running"), None)
    pending = next((s for s in status["stages"] if s["status"] == "pending"), None)
    status["current_stage"] = (running or pending or {}).get("label", "Finished")


async def _run_step_stage(status: dict, key: str, coro_factory, summarize=None) -> Any:
    """Run one Phase 1 cycle step, updating the friendly stage.

    If the underlying cycle step reports 409 "already completed" we treat
    that as a skip — the step was successfully finished in a previous run —
    and mark it completed so the pipeline can continue.
    """
    from fastapi import HTTPException

    _set_stage(status, key, "running")
    _save_status(status)
    try:
        result = await coro_factory()
    except HTTPException as e:
        # 409 "step N already completed" or "already closed" means the step
        # finished in a prior pipeline attempt — skip gracefully.
        detail_str = str(e.detail)
        if e.status_code == 409 and (
            "already completed" in detail_str
            or "already closed" in detail_str
        ):
            logger.info(f"[Phase2 pipeline] stage {key} already done — skipping")
            _set_stage(status, key, "completed", detail={"skipped": True, "reason": detail_str})
            _save_status(status)
            return None
        _set_stage(status, key, "failed", error=detail_str)
        raise
    except Exception as e:
        logger.exception(f"[Phase2 pipeline] stage {key} failed")
        _set_stage(status, key, "failed", error=str(e))
        raise
    _set_stage(status, key, "completed", detail=summarize(result) if summarize else None)
    _save_status(status)
    return result


async def _run_pipeline(period: str, raw: bytes, filename: str) -> None:
    global _running
    status = _running
    try:
        # Lazy import: cycle step functions (Phase 1, unmodified)
        from app.api.v1.endpoints.cycle_routes import (
            step2_actuals, step3_evaluate, step4_graph_update, step5_rca,
            step6_tpke, step7_learn, step8_close, step1_forecast,
        )
        from app.services.cycle_state_store import get_cycle_state_response, cycle_dir
        from app.phase2 import rwdaa
        from app.phase2.graph import connected_manager

        # Make sure the knowledge graph is reachable so Steps 4-6
        # (graph update, RCA, TPKE) run against the live graph
        try:
            await connected_manager()
        except Exception as e:
            logger.warning(f"[Phase2 pipeline] graph connect failed: {e}")

        upload = UploadFile(file=io.BytesIO(raw), filename=filename)
        await _run_step_stage(
            status, "save",
            lambda: step2_actuals(period, upload),
            lambda r: {"rows": r.get("detail", {}).get("rows", r.get("rows"))},
        )

        await _run_step_stage(
            status, "compare",
            lambda: step3_evaluate(period),
            lambda r: {"matched": r.get("detail", {}).get("matched_keys")},
        )

        await _run_step_stage(
            status, "graph",
            lambda: step4_graph_update(period),
            lambda r: None,
        )

        rca = await _run_step_stage(status, "causes", lambda: step5_rca(period))

        await _run_step_stage(status, "patterns", lambda: step6_tpke(period))

        learn = await _run_step_stage(
            status, "retrain",
            lambda: step7_learn(period),
            lambda r: r.get("detail", {}),
        )

        await _run_step_stage(status, "close", lambda: step8_close(period))

        # RWDAA: record this period's agent scores, refresh arbitration weights
        rwdaa_detail = None
        try:
            ep = cycle_dir(period) / "evaluation.json"
            if ep.exists():
                evaluation = json.loads(ep.read_text(encoding="utf-8"))
                rwdaa.record_cycle(period, evaluation)
                weights = rwdaa.compute_weights()
                rwdaa_detail = {"agents_updated": list(weights)}
        except Exception as e:
            logger.warning(f"[Phase2 pipeline] RWDAA update failed: {e}")

        # Forecast the following month so the loop continues automatically
        next_period = None
        try:
            state = get_cycle_state_response()
            next_period = state.get("next_expected_period")
            if next_period:
                await _run_step_stage(
                    status, "next_forecast",
                    lambda: step1_forecast(next_period),
                    lambda r: r.get("detail", {}),
                )
        except Exception as e:
            logger.warning(f"[Phase2 pipeline] next-month forecast failed: {e}")
            _set_stage(status, "next_forecast", "failed", error=str(e))

        status["active"] = False
        status["done"] = True
        status["result"] = {
            "period": period,
            "next_period": next_period,
            "retrained_models": (learn or {}).get("detail", {}).get("retrained_models", []),
            "rwdaa": rwdaa_detail,
            "message": (
                f"Month {period} processed successfully. "
                + (f"Prediction for {next_period} is ready." if next_period else "")
            ).strip(),
        }
        _save_status(status)
        logger.info(f"[Phase2 pipeline] completed for {period}")

        # Notify any connected dashboards
        try:
            from app.api.v1.endpoints.ws import broadcast_event
            await broadcast_event("phase2_cycle_complete", {"period": period, "next_period": next_period})
        except Exception:
            pass

    except Exception as e:
        status["active"] = False
        status["failed"] = True
        status["error"] = str(e)
        status["result"] = {
            "message": (
                f"Processing stopped at “{status.get('current_stage', 'a stage')}” — {e}. "
                "The problem was recorded. You can retry after the issue is resolved."
            )
        }
        _save_status(status)
        logger.exception(f"[Phase2 pipeline] FAILED for {period}")
    finally:
        _running = None
