"""
Phase 2 — RWDAA: Risk-Weighted Dynamic Agent Arbitration
=========================================================
Novelty 2 of Phase 2.

Computes dynamic arbitration weights for the three prediction agents
(demand, supplier, logistics) from three honest, data-grounded signals:

1. Historical performance  — long-run registry metrics (R2 / ROC-AUC)
                              plus each agent's recent monthly scores.
2. Situational risk        — the current risk context of the supply chain
                              (which risk domain is under stress now).
3. Recency                 — only the last N cycle scores count
                              (exponential recency decay).

The normalized weights are used when aggregating per-agent risk signals into
the single "overall supply chain risk" shown to managers. Weights are NEVER
exposed in user-facing responses — managers see outcomes, not the arbitration.

State (score history + last weights) is persisted to:
    <data_dir>/phase2/rwdaa_state.json
"""

from __future__ import annotations

import json
import logging
import math
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

AGENTS = ("demand", "supplier", "logistics")
HISTORY_WINDOW = 6          # recency filter: last N cycles
RECENCY_DECAY = 0.75         # per-cycle decay inside the window
DEFAULT_ACCURACY = 0.50     # used when registry metrics are unavailable
SITUATIONAL_GAIN = 0.6      # how strongly the current context shifts weight
MIN_WEIGHT = 0.15            # no agent is ever fully silenced
NEUTRAL_DEMAND_CONTEXT = 0.25  # demand agent is always somewhat relevant


def _data_dir() -> Path:
    from app.core.config import get_settings
    p = Path(get_settings().model_dir).parent / "phase2"
    p.mkdir(parents=True, exist_ok=True)
    return p


def _state_path() -> Path:
    return _data_dir() / "rwdaa_state.json"


def load_state() -> dict:
    path = _state_path()
    if path.exists():
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            logger.warning("[RWDAA] corrupt state file — resetting")
    return {"score_history": []}


def save_state(state: dict) -> None:
    path = _state_path()
    path.write_text(json.dumps(state, indent=2, default=str), encoding="utf-8")


# ── Signal 1: long-run accuracy from the Phase 1 model registry ───────────────

def _long_run_accuracy() -> dict[str, float]:
    """Read each agent's validation metric (R2 for demand, AUC for the
    classifiers) from data/models/registry.json. Bounded to [0, 1]."""
    try:
        from app.core.config import get_settings
        s = get_settings()
        reg = json.loads((Path(s.model_dir) / "registry.json").read_text(encoding="utf-8"))
    except Exception as e:
        logger.warning(f"[RWDAA] registry unavailable: {e}")
        return {a: DEFAULT_ACCURACY for a in AGENTS}

    def _active_metric(kind: str, regression: bool) -> float:
        versions = [v for v in reg.get(kind, []) if v.get("is_active")]
        if not versions:
            return DEFAULT_ACCURACY
        metrics = versions[-1].get("metrics", {})
        if regression:
            return max(0.0, min(1.0, float(metrics.get("r2", 0.0))))
        return max(0.0, min(1.0, float(metrics.get("roc_auc", metrics.get("auc", 0.0)))))

    return {
        "demand": _active_metric("demand", regression=True),
        "supplier": _active_metric("supplier", regression=False),
        "logistics": _active_metric("logistics", regression=False),
    }


# ── Signal 2: recent monthly performance from evaluation artifacts ───────────

def scores_from_evaluation(evaluation: dict) -> dict[str, float | None]:
    """
    Derive a bounded [0,1] score per agent from a cycle's evaluation.json.

    demand     — 1 / (1 + MAPE/100)   (1.0 = perfect, 0.5 = 100% MAPE)
    supplier   — late-delivery precision (their risk flag quality)
    logistics  — late-delivery F1
    Missing metrics yield None (excluded from history).
    """
    mape = evaluation.get("demand_mape")
    f1 = evaluation.get("late_delivery_f1")
    prec = evaluation.get("late_delivery_precision")
    return {
        "demand": round(1.0 / (1.0 + (mape or 0.0) / 100.0), 4) if mape is not None else None,
        "supplier": round(float(prec), 4) if prec is not None else None,
        "logistics": round(float(f1), 4) if f1 is not None else None,
    }


def record_cycle(period: str, evaluation: dict) -> dict | None:
    """Append this period's per-agent scores to the history. Call after Step 7."""
    scores = scores_from_evaluation(evaluation)
    if all(v is None for v in scores.values()):
        return None
    state = load_state()
    history = state.setdefault("score_history", [])
    history = [h for h in history if h.get("period") != period]  # idempotent
    history.append({
        "period": period,
        "recorded_at": datetime.now(timezone.utc).isoformat(),
        **scores,
    })
    history.sort(key=lambda h: h.get("period", ""))
    state["score_history"] = history[-24:]
    save_state(state)
    return scores


def _recent_performance() -> dict[str, float]:
    """Recency-weighted mean of the last HISTORY_WINDOW cycle scores."""
    acc = _long_run_accuracy()
    state = load_state()
    history = (state.get("score_history") or [])[-HISTORY_WINDOW:]
    if not history:
        return acc
    out: dict[str, float] = {}
    for agent in AGENTS:
        num = 0.0
        den = 0.0
        # newest last → weight newest highest
        for i, h in enumerate(history):
            w = RECENCY_DECAY ** (len(history) - 1 - i)
            v = h.get(agent)
            if v is not None:
                num += w * float(v)
                den += w
        out[agent] = (num / den) if den > 0 else acc[agent]
    return out


# ── Signal 3: situational risk context from the current forecast ──────────────

def situational_context(category_forecasts: list[dict]) -> dict[str, float]:
    """Mean risk per domain in the upcoming forecast (0..1). Boosts the agent
    responsible for the domain that is currently under stress."""
    ctx = {"demand": NEUTRAL_DEMAND_CONTEXT, "supplier": 0.0, "logistics": 0.0}
    sup, log = [], []
    for row in category_forecasts or []:
        s = row.get("supplier_risk")
        l = row.get("logistics_risk")
        if s is not None:
            sup.append(float(s))
        if l is not None:
            log.append(float(l))
    if sup:
        ctx["supplier"] = sum(sup) / len(sup)
    if log:
        ctx["logistics"] = sum(log) / len(log)
    return ctx


# ── Arbitration ───────────────────────────────────────────────────────────────

def compute_weights(category_forecasts: list[dict] | None = None) -> dict[str, float]:
    """
    RWDAA core: weight_i = (accuracy_i blended with recent_i) * (1 + gain * situational_i),
    floored at MIN_WEIGHT and normalized to sum to 1.
    """
    acc = _long_run_accuracy()
    recent = _recent_performance()
    ctx = situational_context(category_forecasts or [])

    raw = {}
    for a in AGENTS:
        blended = 0.5 * acc[a] + 0.5 * recent[a]
        raw[a] = blended * (1.0 + SITUATIONAL_GAIN * ctx[a])

    total = sum(raw.values()) or 1.0
    weights = {a: raw[a] / total for a in AGENTS}

    # floor + renormalize (rounding must not break the sum)
    for a in AGENTS:
        weights[a] = max(MIN_WEIGHT, weights[a])
    total = sum(weights.values())
    weights = {a: round(w / total, 4) for a, w in weights.items()}
    # absorb rounding residue into the largest weight
    residual = round(1.0 - sum(weights.values()), 4)
    if residual:
        top = max(weights, key=weights.get)
        weights[top] = round(weights[top] + residual, 4)
    return weights


def weighted_overall_risk(
    category_forecasts: list[dict],
    weights: dict[str, float] | None = None,
) -> float:
    """
    Aggregate per-agent risk signals into one 0..1 overall risk score using the
    RWDAA arbitration weights. Demand contributes through combined_risk.
    """
    w = weights or compute_weights(category_forecasts)
    sup, log, comb = [], [], []
    for row in category_forecasts or []:
        if row.get("supplier_risk") is not None:
            sup.append(float(row["supplier_risk"]))
        if row.get("logistics_risk") is not None:
            log.append(float(row["logistics_risk"]))
        if row.get("combined_risk") is not None:
            comb.append(float(row["combined_risk"]))

    def _mean(xs: list[float]) -> float:
        return sum(xs) / len(xs) if xs else 0.0

    risk = (
        w.get("supplier", 1 / 3) * _mean(sup)
        + w.get("logistics", 1 / 3) * _mean(log)
        + w.get("demand", 1 / 3) * _mean(comb)
    )
    return round(max(0.0, min(1.0, risk)), 4)


def get_internal_status() -> dict[str, Any]:
    """Diagnostics for admins/tests — never surfaced on the manager dashboard."""
    state = load_state()
    return {
        "history_periods": [h.get("period") for h in state.get("score_history", [])],
        "long_run_accuracy": _long_run_accuracy(),
        "recent_performance": _recent_performance(),
    }
