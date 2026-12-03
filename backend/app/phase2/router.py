"""
Phase 2 — Supply Chain Manager API
====================================
Simple, user-facing endpoints for supply chain managers.

The three research novelties run automatically and invisibly:
  TPKE  — inside the monthly processing pipeline (graph evolution stage)
  RWDAA — app/phase2/rwdaa.py, weights applied to every risk aggregation
  GCRCE — app/phase2/gcrce.py, drives the Root Cause & Recommendations view

This module orchestrates Phase 1 services (cycle steps, forecast, TPKE,
RCA) but never modifies them.
"""

from __future__ import annotations

import json
import logging
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import pandas as pd
from fastapi import APIRouter, File, Form, HTTPException, UploadFile

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v2/manager", tags=["Supply Chain Manager"])


# ── helpers ──────────────────────────────────────────────────────────────────

def _cycle_dir(period: str) -> Path:
    from app.services.cycle_state_store import cycle_dir
    return cycle_dir(period)


def _load_json(path: Path) -> dict:
    if path.exists():
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return {}
    return {}


# Phase 1 risk banding (aligned with dataset_summary auto-forecast)
def _risk_label(score: float | None) -> str:
    if score is None:
        return "—"
    if score >= 0.65:
        return "High"
    if score >= 0.35:
        return "Medium"
    return "Low"


def _risk_color(label: str) -> str:
    return {"High": "critical", "Medium": "warning", "Low": "good"}.get(label, "good")


def _mean(vals: list[float]) -> float | None:
    return round(sum(vals) / len(vals), 4) if vals else None


def _get_forecast() -> dict:
    """Current next-month forecast (Phase 1 auto-forecast, cached server-side)."""
    from app.api.v1.endpoints.dataset_summary import _compute_auto_forecast
    try:
        fc = _compute_auto_forecast()
        if fc.get("ready"):
            return fc
    except Exception as e:
        logger.warning(f"[P2] forecast unavailable: {e}")
    return {}


def _evaluated_periods() -> list[str]:
    from app.core.config import get_settings
    cycle_root = Path(get_settings().model_dir).parent / "cycle"
    if not cycle_root.exists():
        return []
    out = []
    for p in sorted(cycle_root.iterdir()):
        if p.is_dir() and (p / "evaluation.json").exists():
            out.append(p.name)
    return out


def _latest_evaluated_period() -> str | None:
    periods = _evaluated_periods()
    return periods[-1] if periods else None


# ── A. Dashboard ──────────────────────────────────────────────────────────────

@router.get("/dashboard")
async def manager_dashboard() -> dict[str, Any]:
    """KPIs, risk cards, and plain-language insights for the current month."""
    from app.services.cycle_state_store import get_cycle_state_response
    from app.phase2 import rwdaa

    cycle = get_cycle_state_response()
    period = cycle.get("next_expected_period") or cycle.get("current_period") or ""
    trained_through = cycle.get("trained_through") or ""

    fc = _get_forecast()
    cats = fc.get("category_forecasts", [])

    demand_total = None
    late_pct = None
    supplier_pct = None
    if cats:
        demand_vals = [c.get("predicted_demand") for c in cats if c.get("predicted_demand") is not None]
        if demand_vals:
            demand_total = round(sum(demand_vals), 0)
        log_vals = [float(c["logistics_risk"]) for c in cats if c.get("logistics_risk") is not None]
        sup_vals = [float(c["supplier_risk"]) for c in cats if c.get("supplier_risk") is not None]
        late_pct = round(_mean(log_vals) * 100, 1) if log_vals else None
        supplier_pct = round(_mean(sup_vals) * 100, 1) if sup_vals else None

    # RWDAA-weighted overall risk (weights are internal, never exposed)
    overall = None
    try:
        overall = rwdaa.weighted_overall_risk(cats)
    except Exception as e:
        logger.warning(f"[P2 dashboard] RWDAA aggregation failed: {e}")

    # Inventory shortage risk — estimated composite of supplier risk and
    # combined risk (a supplier problem on high combined risk = shortage)
    inventory_score = None
    if cats:
        comp = []
        for c in cats:
            s, k = c.get("supplier_risk"), c.get("combined_risk")
            if s is not None or k is not None:
                comp.append(min(1.0, 0.6 * float(s or 0) + 0.4 * float(k or 0)))
        inventory_score = _mean(comp)

    # ── insights: real TPKE patterns + top risks + last month's accuracy ──
    insights: list[dict] = []

    # 1. TPKE learned patterns (live graph edges, or the latest stored run)
    tpke_insight_count = 0
    try:
        from app.tpke.edge_manager import EdgeManager
        from app.phase2.graph import connected_manager
        conn = await connected_manager()
        edges = await EdgeManager(conn, None).get_all_edges()
        for edge in edges[:3]:
            w = float(edge.get("weight", 0.5))
            f = int(edge.get("frequency", 0) or 0)
            insights.append({
                "text": (
                    f"Recurring pattern: {edge.get('source_id', 'one supplier')} tends to be "
                    f"followed by {edge.get('target_id', 'delivery problems')} "
                    f"(seen {f} times, confidence {w:.0%})."
                ),
                "severity": "warning" if w > 0.6 else "info",
            })
            tpke_insight_count += 1
    except Exception as e:
        logger.info(f"[P2 dashboard] TPKE edges unavailable: {e}")

    if tpke_insight_count == 0:
        last_tpke_p = _latest_evaluated_period()
        if last_tpke_p:
            tpke_data = _load_json(_cycle_dir(last_tpke_p) / "tpke.json")
            for pat in (tpke_data.get("top_patterns") or [])[:2]:
                rel = str(pat.get("relationship", "")).replace("_", " ").lower()
                conf = float(pat.get("confidence", 0) or 0)
                insights.append({
                    "text": (
                        f"Recurring pattern learned from monthly outcomes: {rel} "
                        f"(confidence {conf:.0%})."
                    ),
                    "severity": "info",
                })
                tpke_insight_count += 1

    # 2. Top risk categories from the current forecast
    if cats:
        top_risk = sorted(
            [c for c in cats if c.get("logistics_risk") is not None],
            key=lambda c: c["logistics_risk"], reverse=True,
        )[:2]
        for c in top_risk:
            insights.append({
                "text": (
                    f"{c['category']} shows an elevated late-delivery risk "
                    f"({float(c['logistics_risk']) * 100:.0f}%) in {c['region']}."
                ),
                "severity": "warning" if float(c["logistics_risk"]) >= 0.65 else "info",
            })

    # 3. Last completed month: how accurate were the predictions?
    last_p = _latest_evaluated_period()
    if last_p:
        ev = _load_json(_cycle_dir(last_p) / "evaluation.json")
        mape = ev.get("demand_mape")
        if mape is not None:
            insights.append({
                "text": (
                    f"Last month ({last_p}): predictions were off by {float(mape):.1f}% "
                    f"on average across {ev.get('matched_keys', 0)} category-region pairs."
                ),
                "severity": "info",
            })

    if not insights:
        insights = [{
            "text": "Insights appear here once the first monthly cycle completes.",
            "severity": "info",
        }]

    return {
        "period": period,
        "trained_through": trained_through,
        "kpis": {
            "predicted_demand": demand_total,
            "demand_categories": len(cats) or None,
            "overall_risk": _risk_label(overall),
            "overall_risk_score": overall,
            "overall_risk_color": _risk_color(_risk_label(overall)),
            "late_delivery_risk_pct": late_pct,
            "supplier_risk_pct": supplier_pct,
            "inventory_risk": _risk_label(inventory_score),
            "inventory_risk_score": inventory_score,
            "inventory_risk_color": _risk_color(_risk_label(inventory_score)),
        },
        "insights": insights[:6],
        "last_evaluated_period": last_p,
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }


# ── B. Predictions & Insights ────────────────────────────────────────────────

async def _graph_evidence(category: str, region: str) -> list[str]:
    """Live evidence from the knowledge graph for a category/region:
    product stress, supplier-route reliability, and shipping-lane late rates."""
    try:
        from app.phase2.graph import connected_manager
        conn = await connected_manager()

        evidence: list[str] = []

        # 1. Product-level stress for the category
        recs = await conn.execute_query(
            """
            MATCH (p:Product {category: $cat})
            RETURN count(p) AS products,
                   avg(p.inventory_stress) AS inv_stress,
                   avg(p.demand_volatility) AS volatility,
                   avg(p.forecast_risk) AS frisk
            """,
            {"cat": category},
        )
        if recs and recs[0].get("products"):
            r = recs[0]
            products = int(r.get("products", 0))
            inv = float(r.get("inv_stress") or 0)
            vol = float(r.get("volatility") or 0)
            evidence.append(
                f"{products} tracked products in {category} show an average "
                f"inventory stress of {inv:.0%} and demand volatility of {vol:.0%}."
            )

        # 2. Supplier routes serving this category (and region when available)
        recs = await conn.execute_query(
            """
            MATCH (sr:SupplierRoute {category: $cat})
            WHERE toLower(sr.region) = toLower($region)
            RETURN sr.region AS region, sr.reliability_score AS rel,
                   sr.hist_late_rate AS late, sr.lead_time_std AS lead_std
            ORDER BY sr.reliability_score ASC
            LIMIT 3
            """,
            {"cat": category, "region": region},
        )
        for r in recs[:2]:
            rel = float(r.get("rel") or 0)
            late = float(r.get("late") or 0)
            evidence.append(
                f"Supplier route for {category} in {r.get('region')} runs at "
                f"{rel:.0%} reliability with a {late:.0%} historical late rate."
            )

        # 3. Shipping lanes into the region
        recs = await conn.execute_query(
            """
            MATCH (rt:Route)
            WHERE toLower(rt.order_region) = toLower($region)
            RETURN rt.shipping_mode AS mode, rt.late_delivery_rate AS late,
                   rt.avg_delay AS delay
            ORDER BY rt.late_delivery_rate DESC
            LIMIT 3
            """,
            {"region": region},
        )
        for r in recs[:2]:
            late = float(r.get("late") or 0)
            delay = float(r.get("delay") or 0)
            evidence.append(
                f"{r.get('mode', 'Shipping')} into {region} currently shows a "
                f"{late:.0%} late-delivery rate (avg delay {delay:.1f} days)."
            )

        return evidence[:5]
    except Exception as e:
        logger.info(f"[P2 predictions] graph evidence unavailable: {e}")
        return []


@router.get("/predictions")
async def manager_predictions() -> dict[str, Any]:
    """Next month's demand and risk predictions, with a plain-language,
    evidence-supported explanation of why the system expects them."""
    from app.services.cycle_state_store import get_cycle_state_response

    cycle = get_cycle_state_response()
    target_period = cycle.get("next_expected_period") or ""
    fc = _get_forecast()
    cats = fc.get("category_forecasts", [])

    forecasts = []
    for c in cats:
        log = float(c.get("logistics_risk") or 0)
        sup = float(c.get("supplier_risk") or 0)
        comb = float(c.get("combined_risk") or 0)
        shortage = min(1.0, 0.6 * sup + 0.4 * comb)
        forecasts.append({
            "category": c.get("category", ""),
            "region": c.get("region", ""),
            "predicted_demand": c.get("predicted_demand"),
            "predicted_revenue": c.get("predicted_revenue"),
            "late_delivery_risk": _risk_label(log),
            "late_delivery_risk_pct": round(log * 100, 1),
            "supplier_risk": _risk_label(sup),
            "supplier_risk_pct": round(sup * 100, 1),
            "inventory_risk": _risk_label(shortage),
            "combined_risk_pct": round(comb * 100, 1),
        })

    summary = {}
    if forecasts:
        late_vals = [f["late_delivery_risk_pct"] for f in forecasts]
        summary = {
            "total_categories": len(forecasts),
            "high_risk_count": sum(1 for v in late_vals if v >= 65),
            "medium_risk_count": sum(1 for v in late_vals if 35 <= v < 65),
            "low_risk_count": sum(1 for v in late_vals if v < 35),
            "avg_late_risk_pct": round(sum(late_vals) / len(late_vals), 1),
        }

    # ── why: data-grounded narrative + knowledge-graph evidence ──
    explanation = ""
    evidence: list[str] = []
    if forecasts:
        top = max(forecasts, key=lambda f: f["late_delivery_risk_pct"])
        sup_cue = (
            f"supplier risk is also elevated ({top['supplier_risk_pct']}%)"
            if top["supplier_risk_pct"] >= 35
            else "supplier risk stays low"
        )
        explanation = (
            f"For {target_period or 'next month'}, the highest late-delivery risk is "
            f"{top['late_delivery_risk_pct']}% for {top['category']} in {top['region']}. "
            f"The prediction is based on this category's recent order volumes, historical "
            f"shipping delays, and current supplier conditions — {sup_cue}. "
            f"On average across {len(forecasts)} categories, late-delivery risk is "
            f"{summary.get('avg_late_risk_pct')}%."
        )
        evidence = await _graph_evidence(top["category"], top["region"])
    else:
        explanation = "Predictions will appear once the forecast is generated."

    return {
        "target_period": target_period,
        "trained_through": fc.get("trained_through", ""),
        "overall_confidence": fc.get("overall_confidence"),
        "summary": summary,
        "forecasts": forecasts,
        "explanation": explanation,
        "evidence": evidence,
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }


# ── C. Monthly Actual Data ────────────────────────────────────────────────────

@router.get("/monthly-context")
async def monthly_context() -> dict[str, Any]:
    """What the upload section needs: expected period, evaluated history,
    current processing state."""
    from app.services.cycle_state_store import get_cycle_state_response
    from app.phase2 import pipeline

    cycle = get_cycle_state_response()
    expected = cycle.get("next_expected_period") or ""
    forecast_ready = False
    if expected:
        forecast_ready = (_cycle_dir(expected) / "forecast.json").exists()

    return {
        "expected_period": expected,
        "forecast_ready": forecast_ready,
        "evaluated_periods": _evaluated_periods(),
        "processing": pipeline.get_status(),
    }


@router.post("/upload-actuals")
async def manager_upload_actuals(
    file: UploadFile = File(...),
    period: str = Form(...),
) -> dict[str, Any]:
    """
    Upload the actual monthly CSV. After validation, the full monthly
    workflow (compare, RCA, graph evolution, learning, retraining, next
    forecast) runs in the background. Poll /processing-status.
    """
    import io
    from app.ingestion.schema_adapter import adapt
    from app.services.cycle_state_store import get_cycle_state_response
    from app.phase2 import pipeline

    if not file.filename or not file.filename.lower().endswith(".csv"):
        raise HTTPException(400, "Please upload a CSV file.")

    raw = await file.read()
    try:
        df = pd.read_csv(io.BytesIO(raw))
        df.columns = [str(c).strip() for c in df.columns]
    except Exception:
        raise HTTPException(400, "Could not read the file. Please make sure it is a valid CSV.")

    if len(df) == 0:
        raise HTTPException(422, "The uploaded file contains no data rows.")

    # Full Phase 1 schema validation, synchronously so the user gets a
    # clear, immediate error message.
    try:
        _, schema_report = adapt(df)
        if not schema_report.ok:
            raise HTTPException(
                422,
                f"The file is missing required columns: {schema_report.missing}. "
                "Please check the template and try again.",
            )
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(422, f"The file format could not be validated: {e}")

    # Period checks
    date_col = next((c for c in df.columns if "order date" in c.lower()), None)
    if date_col is None:
        raise HTTPException(
            422,
            "The file is missing the order date column, which is required to "
            "verify the month.",
        )
    dates = pd.to_datetime(df[date_col], errors="coerce")
    in_period = dates.dt.strftime("%Y-%m") == period
    if in_period.sum() == 0:
        raise HTTPException(
            422,
            f"No rows found for {period}. Please check that this file contains "
            "data for the correct month.",
        )

    state = get_cycle_state_response()
    expected = state.get("next_expected_period")
    if expected and period != expected:
        raise HTTPException(
            409,
            f"The system expects data for {expected}, not {period}. "
            "Please upload the correct month.",
        )

    # Duplicate upload prevention: only block if the period is fully closed.
    # If actuals exist but the period is still open (partial pipeline run),
    # allow the pipeline to resume — completed steps will be skipped gracefully.
    period_state = next(
        (p for p in state.get("available_periods", []) if p["period"] == period),
        None,
    )
    already_closed = bool(period_state and period_state.get("closed_at"))
    actuals_exist = (_cycle_dir(period) / "actuals.parquet").exists()

    if actuals_exist and already_closed:
        raise HTTPException(
            409,
            f"Actual data for {period} has already been uploaded and fully processed. "
            f"The next expected period is {expected or 'unknown'}.",
        )

    if pipeline.is_processing():
        raise HTTPException(
            409,
            "Monthly data is still being processed. Please wait for it to finish.",
        )

    # Ensure a forecast exists for the period (auto-generate if missing)
    if not (_cycle_dir(period) / "forecast.json").exists():
        try:
            from app.api.v1.endpoints.cycle_routes import step1_forecast
            await step1_forecast(period)
        except Exception as e:
            raise HTTPException(
                409,
                f"A prediction for {period} must exist before uploading actuals, "
                f"and it could not be generated automatically: {e}",
            )

    try:
        pipeline_status = await pipeline.start_monthly_processing(period, raw, file.filename)
    except RuntimeError as e:
        raise HTTPException(409, str(e))

    return {
        "success": True,
        "accepted": True,
        "period": period,
        "rows_valid": int(in_period.sum()),
        "message": (
            f"File accepted — {int(in_period.sum()):,} rows for {period}. "
            "The system is now comparing predictions with actuals, analyzing causes, "
            "and learning from this month. This runs in the background and can take "
            "a few minutes (models are retrained)."
        ),
        "processing_status": pipeline_status,
    }


@router.get("/processing-status")
async def processing_status() -> dict[str, Any]:
    """Live status of the monthly processing workflow."""
    from app.phase2 import pipeline
    return pipeline.get_status()


@router.get("/comparison")
async def manager_comparison(period: str | None = None) -> dict[str, Any]:
    """Predicted vs actual for an evaluated period (default: latest)."""
    periods = _evaluated_periods()
    if not periods:
        return {
            "available": False,
            "periods": [],
            "message": "No monthly comparison available yet. Upload actual data to see it.",
        }
    if not period or period not in periods:
        period = periods[-1]

    ev = _load_json(_cycle_dir(period) / "evaluation.json")
    records = [
        {
            "label": f"{r.get('category', '')} / {r.get('region', '')}",
            "category": r.get("category"),
            "region": r.get("region"),
            "predicted": r.get("predicted"),
            "actual": r.get("actual"),
            "deviation_pct": r.get("deviation_pct"),
        }
        for r in ev.get("comparison_records", [])
        if r.get("actual") is not None
    ]
    matched = [r for r in records if r["predicted"] is not None]
    matched.sort(key=lambda r: abs(r["deviation_pct"] or 0), reverse=True)

    return {
        "available": True,
        "period": period,
        "periods": periods,
        "records": records,
        "top_deviations": matched[:15],
        "metrics": {
            "demand_mape": ev.get("demand_mape"),
            "demand_mae": ev.get("demand_mae"),
            "matched_keys": ev.get("matched_keys"),
            "forecast_keys": ev.get("forecast_keys"),
            "late_delivery_f1": ev.get("late_delivery_f1"),
            "worst_deviation": ev.get("worst_deviation"),
        },
    }


# ── D. Root Cause & Recommendations ───────────────────────────────────────────

@router.get("/root-cause")
async def manager_root_cause(period: str | None = None) -> dict[str, Any]:
    """Plain-language root cause analysis with GCRCE counterfactual
    recommendations, for the latest evaluated period."""
    from app.phase2 import gcrce

    periods = _evaluated_periods()
    if not periods:
        return {
            "available": False,
            "message": "No root cause analysis available yet. "
                       "Upload actual monthly data to generate it.",
            "period": None,
        }
    if not period or period not in periods:
        period = periods[-1]

    ev = _load_json(_cycle_dir(period) / "evaluation.json")
    rca = _load_json(_cycle_dir(period) / "rca.json")
    tpke = _load_json(_cycle_dir(period) / "tpke.json")

    report = rca.get("report", rca) or {}

    gcrce_report = gcrce.generate_report(
        period=period,
        evaluation=ev,
        rca_report=report,
        tpke=tpke,
    )

    return {
        "available": True,
        "period": period,
        "periods": periods,
        "what_went_wrong": gcrce_report["what_went_wrong"],
        "disruptions": gcrce_report["disruptions"],
        "contributing_factors": gcrce_report["contributing_factors"],
        "supply_chain_path": gcrce_report["supply_chain_path"],
        "what_could_have_prevented": gcrce_report["what_could_have_prevented"],
        "intervention_scenarios": gcrce_report["intervention_scenarios"],
        "best_intervention": gcrce_report["best_intervention"],
        "recommendations": gcrce_report["recommendations"],
        "evidence_note": gcrce_report["evidence_note"],
        "metrics": {
            "demand_mape": ev.get("demand_mape"),
            "late_delivery_f1": ev.get("late_delivery_f1"),
        },
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }
