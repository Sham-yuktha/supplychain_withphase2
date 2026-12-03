"""
Phase 2 — GCRCE: GraphRAG-Guided Counterfactual Root Cause Explanation
=======================================================================
Novelty 3 of Phase 2.

Given a completed monthly cycle's artifacts (evaluation.json, rca.json,
tpke.json, forecast), GCRCE:

1. Identifies the actual disruptions (demand deviations, late-delivery
   performance) from measured data — never invented.
2. Retrieves the relevant supply chain relationship path (from the Phase 1
   RCA graph traversal).
3. Identifies contributing factors (RCA risk contributors + TPKE patterns).
4. Generates alternative intervention scenarios ("what if we had ...").
5. Evaluates the scenarios against the *observed* evidence only: each
   scenario states the real number it addresses (deviation %, risk score,
   pattern confidence) and the estimated nature of its effect.
6. Recommends the most useful feasible intervention.

HONESTY RULES (enforced here):
- No invented prevention percentages or causal claims.
- Every counterfactual is explicitly marked estimated=True.
- Every scenario carries a `basis` string citing the measured evidence.
- Confirmed observations and estimated outcomes are kept in separate fields.
"""

from __future__ import annotations

import logging
from typing import Any

logger = logging.getLogger(__name__)

DEVIATION_ALERT = 10.0  # % deviation that counts as a disruption


# ── 1. Identify actual disruptions (confirmed) ────────────────────────────────

def identify_disruptions(evaluation: dict) -> list[dict]:
    """Confirmed disruptions from the measured comparison of predicted vs actual."""
    disruptions: list[dict] = []
    records = [
        r for r in evaluation.get("comparison_records", [])
        if r.get("deviation_pct") is not None and r.get("actual") is not None
    ]
    ranked = sorted(records, key=lambda r: abs(r["deviation_pct"]), reverse=True)
    for r in ranked[:3]:
        dev = float(r["deviation_pct"])
        if abs(dev) < DEVIATION_ALERT:
            continue
        disruptions.append({
            "type": "demand_under_forecast" if dev > 0 else "demand_over_forecast",
            "category": r.get("category", ""),
            "region": r.get("region", ""),
            "deviation_pct": round(dev, 1),
            "actual": r.get("actual"),
            "predicted": r.get("predicted"),
            "confirmed": True,
        })
    late_f1 = evaluation.get("late_delivery_f1")
    if late_f1 is not None and float(late_f1) < 0.60:
        disruptions.append({
            "type": "late_delivery_miss",
            "detail": f"Late-delivery detection quality was low this month (F1 = {float(late_f1):.2f}).",
            "confirmed": True,
        })
    return disruptions


# ── 2 & 3. Contributing factors and relationship path ─────────────────────────

def contributing_factors(rca_report: dict, evaluation: dict) -> list[dict]:
    """Plain-language factors. RCA contributors are confirmed; TPKE pattern
    links are recurring evidence, not proven causes — labelled as such."""
    factors: list[dict] = []
    FACTOR_MAP = {
        "Category": "Product category demand shift",
        "Region": "Regional logistics disruption",
        "Supplier": "Supplier delivery delay",
        "Shipment": "Shipment routing issue",
        "Product": "Product availability constraint",
        "Warehouse": "Warehouse capacity constraint",
    }
    for c in (rca_report.get("risk_contributors") or [])[:5]:
        etype = c.get("type") or c.get("entity_type") or ""
        eid = c.get("entity_id") or c.get("id") or ""
        score = float(c.get("score", 0) or 0)
        if not eid:
            continue
        label = FACTOR_MAP.get(etype, etype or "Supply chain factor")
        factors.append({
            "factor": f"{label}: {eid}",
            "evidence": "Identified in the root cause graph analysis for this month.",
            "impact": "High" if score > 0.7 else "Medium" if score > 0.4 else "Low",
            "confirmed": True,
        })
    if not factors:
        worst = evaluation.get("worst_deviation") or {}
        if worst.get("category"):
            where = f" in {worst.get('region')}" if worst.get("region") else ""
            factors.append({
                "factor": f"Demand shift for {worst['category']}{where}",
                "evidence": (
                    f"Actual demand differed from the forecast by "
                    f"{abs(float(worst.get('deviation_pct') or 0)):.1f}%."
                ),
                "impact": "High",
                "confirmed": True,
            })
    return factors


def relationship_path(rca_report: dict) -> list[str]:
    """The supply chain relationship path, in order, plain language."""
    chain = rca_report.get("causal_chain") or rca_report.get("paths") or []
    steps = []
    for step in chain:
        desc = step.get("description") or step.get("path") or ""
        if desc:
            steps.append(str(desc))
    return steps


# ── 4 & 5. Counterfactual scenarios, evaluated against observed evidence ─────

def _scenario_templates(disruptions: list[dict], rca_report: dict, evaluation: dict) -> list[dict]:
    """Build intervention scenarios. Each cites the measured evidence it addresses."""
    scenarios: list[dict] = []
    worst = evaluation.get("worst_deviation") or {}
    cat = worst.get("category") or (disruptions[0].get("category", "") if disruptions else "")

    for d in disruptions:
        if d["type"] == "demand_under_forecast":
            dev = d["deviation_pct"]
            scenarios.append({
                "action": (
                    f"Raise safety stock and pull forward orders for {d['category']} "
                    f"in {d['region']} when leading indicators point up."
                ),
                "expected_effect": (
                    f"Had a buffer roughly matching the {dev:.1f}% under-forecast been in place, "
                    "the stock shortfall would likely have been smaller. The exact reduction "
                    "cannot be computed from this month's data alone."
                ),
                "addresses": f"{d['category']} in {d['region']} — actual demand was {dev:.1f}% above forecast.",
                "basis": f"Measured deviation of {dev:.1f}% between predicted and actual demand.",
                "estimated": True,
            })
        elif d["type"] == "demand_over_forecast":
            dev = abs(d["deviation_pct"])
            scenarios.append({
                "action": (
                    f"Apply a demand-forecast adjustment for {d['category']} "
                    f"before committing to purchase quantities."
                ),
                "expected_effect": (
                    f"Ordering to the forecast would have bought roughly {dev:.1f}% more than "
                    "needed; a corrected forecast would likely have reduced excess inventory. "
                    "The exact saving depends on holding costs, not measured here."
                ),
                "addresses": f"{d['category']} in {d['region']} — actual demand was {dev:.1f}% below forecast.",
                "basis": f"Measured deviation of {d['deviation_pct']:.1f}%.",
                "estimated": True,
            })
        elif d["type"] == "late_delivery_miss":
            scenarios.append({
                "action": "Review carrier allocation and expedite the lanes with the highest late-delivery risk.",
                "expected_effect": (
                    "Targeting the specific lanes that missed would likely improve on-time "
                    "performance; the current month shows the detection itself was weak, so "
                    "better lane monitoring is the first step."
                ),
                "addresses": d["detail"],
                "basis": d["detail"],
                "estimated": True,
            })

    # Supplier-focused counterfactual when the RCA graph implicates a supplier
    for c in (rca_report.get("risk_contributors") or []):
        etype = (c.get("type") or c.get("entity_type") or "").lower()
        if "supplier" in etype and c.get("entity_id"):
            scenarios.append({
                "action": (
                    f"Qualify a backup supplier for {c['entity_id']} and split a share of "
                    f"{cat or 'the affected'} volume to it."
                ),
                "expected_effect": (
                    "A qualified alternative would likely have absorbed part of the delay. "
                    "How much cannot be established from one month of data."
                ),
                "addresses": f"Supplier {c['entity_id']} appeared on the root cause path.",
                "basis": "Supplier node ranked in the RCA graph for this month's disruption.",
                "estimated": True,
            })
            break

    # Deduplicate by action (multiple disruptions can suggest the same move)
    seen: set[str] = set()
    unique: list[dict] = []
    for s in scenarios:
        if s["action"] not in seen:
            seen.add(s["action"])
            unique.append(s)
    return unique


def _tpke_recommendations(tpke: dict, limit: int = 3) -> list[str]:
    """Monitoring advice grounded in TPKE's recurring pattern confidences."""
    recs = []
    for pat in (tpke.get("top_patterns") or [])[:limit]:
        rel = str(pat.get("relationship", "")).replace("_", " ").lower()
        conf = float(pat.get("confidence", 0) or 0)
        recs.append(
            f"Watch for {rel} events — this sequence recurred with "
            f"{conf:.0%} confidence in historical data."
        )
    return recs


# ── 6. Full GCRCE report ─────────────────────────────────────────────────────

def generate_report(
    period: str,
    evaluation: dict,
    rca_report: dict,
    tpke: dict,
) -> dict[str, Any]:
    """Assemble the full GCRCE output for the Root Cause & Recommendations view."""
    disruptions = identify_disruptions(evaluation)
    factors = contributing_factors(rca_report, evaluation)
    path = relationship_path(rca_report)
    scenarios = _scenario_templates(disruptions, rca_report, evaluation)
    tpke_recs = _tpke_recommendations(tpke)

    worst = evaluation.get("worst_deviation") or {}
    cat = worst.get("category") or (disruptions[0].get("category", "") if disruptions else "")
    reg = worst.get("region", "")
    dev = worst.get("deviation_pct")

    if dev is not None and abs(float(dev)) >= DEVIATION_ALERT:
        direction = "higher" if float(dev) > 0 else "lower"
        what_went_wrong = (
            f"Actual demand for {cat}{f' in {reg}' if reg else ''} came in "
            f"{abs(float(dev)):.1f}% {direction} than forecast."
        )
        if float(dev) > 0:
            what_went_wrong += " The shortfall pushed replenishment behind demand and added delivery pressure."
        else:
            what_wrong_note = " Orders were sized to a demand that did not materialise."
            what_went_wrong += what_wrong_note
    elif disruptions:
        what_went_wrong = disruptions[0].get("detail", "Delivery performance deviated from the forecast.")
    else:
        what_went_wrong = (
            "No major disruption was detected this month — predictions and actuals "
            "stayed within the normal range."
        )

    # Best intervention: the scenario addressing the largest measured disruption
    best = scenarios[0] if scenarios else None
    if best is None:
        best = {
            "action": f"Keep monitoring {cat or 'top'} demand and supplier lead times monthly.",
            "expected_effect": "No disruption exceeded the alert threshold this month.",
            "addresses": "Preventive monitoring.",
            "basis": "No confirmed disruption in this period.",
            "estimated": False,
        }

    recommendations = [s["action"] for s in scenarios[:3]] + tpke_recs
    if not recommendations:
        recommendations = [
            "Continue the monthly forecast-upload cycle so the system keeps learning.",
        ]

    prevention_narrative = ""
    if best.get("estimated"):
        prevention_narrative = (
            f"{best['action']} {best['expected_effect']} "
            "(Estimated outcome — based on this month's measured deviation and the "
            "root cause path, not on a controlled experiment.)"
        )
    else:
        prevention_narrative = best["expected_effect"]

    return {
        "period": period,
        "what_went_wrong": what_went_wrong,
        "disruptions": disruptions,          # confirmed, measured
        "contributing_factors": factors,    # confirmed graph findings
        "supply_chain_path": path,           # confirmed relationship path
        "what_could_have_prevented": prevention_narrative,
        "intervention_scenarios": scenarios,  # every one estimated=True with basis
        "best_intervention": best,
        "recommendations": recommendations,
        "evidence_note": (
            "Confirmed observations come from the measured comparison of predicted and "
            "actual data. Counterfactual outcomes are estimates and are labelled as such."
        ),
    }
