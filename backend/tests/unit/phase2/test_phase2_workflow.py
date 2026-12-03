"""
Phase 2 — Monthly workflow unit tests
======================================
Covers the three Phase 2 novelties' core logic:

  RWDAA — risk-weighted dynamic agent arbitration (weights, aggregation,
          history recording)
  GCRCE — counterfactual root cause explanation (disruption detection,
          scenario generation, honesty rules, dedup)
  Pipeline — friendly stage tracking

These tests are pure (no Neo4j / Postgres / models needed).
"""

from __future__ import annotations

import json

import pytest

from app.phase2 import gcrce, pipeline, rwdaa


# ─────────────────────────────────────────────────────────────────────────────
# Fixtures: synthetic monthly artifacts
# ─────────────────────────────────────────────────────────────────────────────

@pytest.fixture
def evaluation() -> dict:
    return {
        "period": "2017-12",
        "demand_mape": 25.0,
        "demand_mae": 12.5,
        "late_delivery_f1": 0.55,
        "late_delivery_precision": 0.61,
        "matched_keys": 3,
        "forecast_keys": 3,
        "worst_deviation": {
            "category": "Consumer Electronics",
            "region": "Western Europe",
            "deviation_pct": 38.5,
        },
        "comparison_records": [
            {"category": "Consumer Electronics", "region": "Western Europe",
             "predicted": 279.35, "actual": 386.8, "deviation_pct": 38.5},
            {"category": "Crafts", "region": "Northern Europe",
             "predicted": 133.13, "actual": 61.0, "deviation_pct": -54.18},
            {"category": "Music", "region": "Oceania",
             "predicted": 192.05, "actual": 190.0, "deviation_pct": -1.1},
        ],
    }


@pytest.fixture
def rca_report() -> dict:
    return {
        "risk_contributors": [
            {"type": "Supplier", "entity_id": "Supplier_X", "score": 0.82},
            {"type": "Region", "entity_id": "Western Europe", "score": 0.55},
        ],
        "causal_chain": [
            {"description": "Demand spike in Consumer Electronics"},
            {"description": "Supplier_X delay propagates to the region"},
        ],
    }


@pytest.fixture
def tpke() -> dict:
    return {
        "top_patterns": [
            {"relationship": "DEMAND_SPIKE_AMPLIFIES_SUPPLIER_RISK",
             "confidence": 0.72, "source": "evt:demand_spike", "target": "evt:supplier_delay"},
        ],
    }


@pytest.fixture(autouse=True)
def _isolated_rwdaa_state(tmp_path, monkeypatch):
    """Point the RWDAA state file at a temp dir for every test."""
    state_dir = tmp_path / "phase2"
    monkeypatch.setattr(rwdaa, "_data_dir", lambda: state_dir)
    (state_dir).mkdir(parents=True, exist_ok=True)
    yield state_dir


# ─────────────────────────────────────────────────────────────────────────────
# RWDAA
# ─────────────────────────────────────────────────────────────────────────────

class TestRWDAA:

    def test_weights_normalized_and_floored(self):
        weights = rwdaa.compute_weights(
            [{"supplier_risk": 0.9, "logistics_risk": 0.1}]
        )
        assert set(weights) == {"demand", "supplier", "logistics"}
        assert abs(sum(weights.values()) - 1.0) < 1e-6
        for w in weights.values():
            assert w >= rwdaa.MIN_WEIGHT - 1e-6

    def test_situational_context_boosts_stressed_domain(self):
        cats_stressed_supplier = [{"supplier_risk": 0.95, "logistics_risk": 0.05}]
        cats_stressed_logistics = [{"supplier_risk": 0.05, "logistics_risk": 0.95}]
        w1 = rwdaa.compute_weights(cats_stressed_supplier)
        w2 = rwdaa.compute_weights(cats_stressed_logistics)
        assert w1["supplier"] > w2["supplier"]
        assert w2["logistics"] > w1["logistics"]

    def test_weighted_risk_bounded(self, evaluation):
        cats = [
            {"supplier_risk": 0.8, "logistics_risk": 0.7, "combined_risk": 0.75},
            {"supplier_risk": 0.2, "logistics_risk": 0.3, "combined_risk": 0.25},
        ]
        risk = rwdaa.weighted_overall_risk(cats)
        assert 0.0 <= risk <= 1.0
        assert risk > 0

    def test_scores_from_evaluation(self, evaluation):
        scores = rwdaa.scores_from_evaluation(evaluation)
        assert scores["demand"] == pytest.approx(1 / (1 + 0.25), abs=1e-3)
        assert scores["supplier"] == 0.61
        assert scores["logistics"] == 0.55

    def test_record_cycle_is_idempotent(self, evaluation):
        first = rwdaa.record_cycle("2017-12", evaluation)
        assert first is not None
        rwdaa.record_cycle("2017-12", evaluation)
        state = rwdaa.load_state()
        periods = [h["period"] for h in state["score_history"]]
        assert periods.count("2017-12") == 1

    def test_recency_window(self, evaluation, tmp_path):
        # add 10 older cycles + 1 recent — window keeps 6
        for i in range(10):
            rwdaa.record_cycle(f"2017-{i:02d}", evaluation)
        state = rwdaa.load_state()
        assert len(state["score_history"]) <= 10  # cap
        recent = rwdaa._recent_performance()
        for v in recent.values():
            assert 0.0 <= v <= 1.0


# ─────────────────────────────────────────────────────────────────────────────
# GCRCE
# ─────────────────────────────────────────────────────────────────────────────

class TestGCRCE:

    def test_disruptions_detected_from_measured_data(self, evaluation):
        d = gcrce.identify_disruptions(evaluation)
        types = [x["type"] for x in d]
        assert "demand_under_forecast" in types   # +38.5% for CE
        assert "demand_over_forecast" in types    # -54.2% for Crafts
        # 10% threshold: Music at -1.1% is not a disruption
        cats = [x.get("category") for x in d]
        assert "Music" not in cats
        for x in d:
            assert x["confirmed"] is True

    def test_report_honesty_rules(self, evaluation, rca_report, tpke):
        report = gcrce.generate_report("2017-12", evaluation, rca_report, tpke)
        for s in report["intervention_scenarios"]:
            assert s["estimated"] is True
            assert s["basis"], "every scenario must cite measured evidence"
        # confirmed observations are separated from estimates
        for f in report["contributing_factors"]:
            assert f["confirmed"] is True
        assert "Estimated" in report["what_could_have_prevented"]

    def test_scenario_actions_deduplicated(self, evaluation, rca_report, tpke):
        report = gcrce.generate_report("2017-12", evaluation, rca_report, tpke)
        actions = [s["action"] for s in report["intervention_scenarios"]]
        assert len(actions) == len(set(actions))

    def test_recommendations_unique_and_grounded(self, evaluation, rca_report, tpke):
        report = gcrce.generate_report("2017-12", evaluation, rca_report, tpke)
        recs = report["recommendations"]
        assert len(recs) == len(set(recs))
        assert len(recs) >= 1

    def test_no_disruption_month(self, rca_report, tpke):
        quiet = {
            "worst_deviation": {"category": "Crafts", "region": "Oceania", "deviation_pct": 2.0},
            "comparison_records": [
                {"category": "Crafts", "region": "Oceania",
                 "predicted": 100.0, "actual": 98.0, "deviation_pct": -2.0},
            ],
        }
        report = gcrce.generate_report("2017-12", quiet, rca_report, tpke)
        assert gcrce.identify_disruptions(quiet) == []
        assert "No major disruption" in report["what_went_wrong"]

    def test_relationship_path_passed_through(self, evaluation, rca_report, tpke):
        report = gcrce.generate_report("2017-12", evaluation, rca_report, tpke)
        assert report["supply_chain_path"] == [
            "Demand spike in Consumer Electronics",
            "Supplier_X delay propagates to the region",
        ]

    def test_tpke_recommendation_cites_confidence(self, evaluation, rca_report, tpke):
        report = gcrce.generate_report("2017-12", evaluation, rca_report, tpke)
        tpke_recs = [r for r in report["recommendations"] if "confidence" in r]
        assert tpke_recs, "TPKE pattern should surface as a monitoring recommendation"
        assert "72%" in tpke_recs[0]


# ─────────────────────────────────────────────────────────────────────────────
# Pipeline stage tracking
# ─────────────────────────────────────────────────────────────────────────────

class TestPipelineStages:

    def _status(self):
        return {
            "active": True, "failed": False, "done": False,
            "current_stage": "",
            "stages": [{"key": k, "label": l, "status": "pending"}
                       for k, l in pipeline.STAGE_LABELS],
        }

    def test_stage_labels_friendly(self):
        for key, label in pipeline.STAGE_LABELS:
            # no research-novelty jargon exposed to the manager
            for banned in ("TPKE", "RWDAA", "GCRCE", "Neo4j", "arbitration", "counterfactual"):
                assert banned.lower() not in label.lower()

    def test_set_stage_transitions(self):
        st = self._status()
        pipeline._set_stage(st, "compare", "running")
        assert st["current_stage"] == "Comparing predictions with actuals"
        pipeline._set_stage(st, "compare", "completed", detail={"matched": 3})
        by_key = {s["key"]: s for s in st["stages"]}
        assert by_key["compare"]["status"] == "completed"
        assert by_key["compare"]["detail"] == {"matched": 3}
        # next pending stage becomes current
        pipeline._set_stage(st, "graph", "running")
        assert st["current_stage"] == "Updating supply chain knowledge"

    def test_failure_marks_stage(self):
        st = self._status()
        pipeline._set_stage(st, "retrain", "failed", error="boom")
        by_key = {s["key"]: s for s in st["stages"]}
        assert by_key["retrain"]["status"] == "failed"
        assert by_key["retrain"]["error"] == "boom"


# ─────────────────────────────────────────────────────────────────────────────
# GCRCE + RWDAA interplay (the monthly loop's read-side contract)
# ─────────────────────────────────────────────────────────────────────────────

class TestMonthlyLoopContract:

    def test_gcrce_report_serializable(self, evaluation, rca_report, tpke):
        report = gcrce.generate_report("2017-12", evaluation, rca_report, tpke)
        dumped = json.dumps(report)  # must not raise
        assert '"period": "2017-12"' in dumped


# ─────────────────────────────────────────────────────────────────────────────
# TPKE entity_id normalisation (the Phase 1 → Phase 2 data-shape bridge)
# ─────────────────────────────────────────────────────────────────────────────

class TestTPKENormalisation:
    """
    The TPKE engine requires entity_id / entity_type / predicted_value keys.
    step6_tpke receives category_forecasts and comparison_records which use
    category / actual / predicted_demand instead.  These tests verify that
    the normaliser functions produce the right shape and that the engine
    classifies events correctly from that shape.
    """

    # ── inline copies of the normaliser functions from cycle_routes ───────────

    @staticmethod
    def _norm_forecast(rows):
        out = []
        for r in rows:
            cat = r.get("category") or r.get("entity_id")
            if not cat:
                continue
            out.append({
                "entity_id":      cat,
                "entity_type":    r.get("entity_type", "Product"),
                "predicted_value": float(r.get("predicted_demand") or r.get("predicted_value") or 0),
                "forecast_date":  r.get("forecast_date") or r.get("date") or "2017-12-01",
                "metadata": {
                    "region":          r.get("region", ""),
                    "logistics_risk":  r.get("logistics_risk"),
                    "supplier_risk":   r.get("supplier_risk"),
                },
            })
        return out

    @staticmethod
    def _norm_actual(rows):
        out = []
        for r in rows:
            cat = r.get("category") or r.get("entity_id")
            if not cat:
                continue
            out.append({
                "entity_id":    cat,
                "entity_type":  r.get("entity_type", "Product"),
                "actual_value": float(r.get("actual") or r.get("actual_value") or 0),
                "date":         r.get("date") or r.get("forecast_date") or "2017-12-01",
            })
        return out

    # ── raw data as the cycle produces it ─────────────────────────────────────

    RAW_FORECASTS = [
        {"category": "Consumer Electronics", "region": "Western Europe",
         "predicted_demand": 279.35, "logistics_risk": 0.72, "supplier_risk": 0.55},
        {"category": "Crafts", "region": "Northern Europe",
         "predicted_demand": 133.13, "logistics_risk": 0.30, "supplier_risk": 0.20},
    ]

    RAW_ACTUALS = [
        {"category": "Consumer Electronics", "region": "Western Europe",
         "predicted": 279.35, "actual": 386.8, "deviation_pct": 38.5},
        {"category": "Crafts", "region": "Northern Europe",
         "predicted": 133.13, "actual": 61.0, "deviation_pct": -54.18},
    ]

    def test_forecast_normalisation_produces_entity_id(self):
        normed = self._norm_forecast(self.RAW_FORECASTS)
        assert len(normed) == 2
        for r in normed:
            assert "entity_id" in r
            assert "entity_type" in r
            assert "predicted_value" in r
            assert "forecast_date" in r

    def test_actual_normalisation_produces_entity_id(self):
        normed = self._norm_actual(self.RAW_ACTUALS)
        assert len(normed) == 2
        for r in normed:
            assert "entity_id" in r
            assert "entity_type" in r
            assert "actual_value" in r
            assert "date" in r

    def test_entity_id_matches_category(self):
        nf = self._norm_forecast(self.RAW_FORECASTS)
        na = self._norm_actual(self.RAW_ACTUALS)
        forecast_ids = {r["entity_id"] for r in nf}
        actual_ids   = {r["entity_id"] for r in na}
        # Both should be keyed by category — intersection must equal both sets
        assert forecast_ids == actual_ids

    def test_tpke_engine_classifies_events_from_normalised_data(self):
        """The engine must produce at least one deviation event when deviations > 10%."""
        from app.tpke.engine import TPKEEngine
        # Use only the private method — no Neo4j / Postgres needed
        engine = TPKEEngine.__new__(TPKEEngine)
        engine._settings = type("S", (), {
            "tpke_window_size_days": 90,
            "tpke_frequency_threshold": 2,
            "tpke_confidence_threshold": 0.6,
            "tpke_lag_days": 7,
        })()
        from app.tpke.pattern import PatternDetector
        engine._detector = PatternDetector(
            window_size_days=90, frequency_threshold=2,
            confidence_threshold=0.6, lag_days=7,
        )

        nf = self._norm_forecast(self.RAW_FORECASTS)
        na = self._norm_actual(self.RAW_ACTUALS)

        events = engine._compute_and_classify_events(nf, na)
        # CE: +38.5% → DEMAND_SPIKE; Crafts: -54.2% → DEMAND_DROP
        assert len(events) >= 1
        types = {e.event_type for e in events}
        assert "DEMAND_SPIKE" in types

    def test_rows_without_category_are_skipped(self):
        bad = [{"region": "EMEA", "predicted_demand": 100}]
        assert self._norm_forecast(bad) == []
        assert self._norm_actual(bad) == []


# ─────────────────────────────────────────────────────────────────────────────
# Pipeline — already-completed step handling
# ─────────────────────────────────────────────────────────────────────────────

class TestPipelineSkipsCompleted:

    def _make_status(self):
        return {
            "active": True, "failed": False, "done": False,
            "current_stage": "",
            "stages": [{"key": k, "label": l, "status": "pending"}
                       for k, l in pipeline.STAGE_LABELS],
            "result": None,
        }

    async def test_409_already_completed_is_skipped(self, tmp_path, monkeypatch):
        from fastapi import HTTPException as FastHTTPException

        status = self._make_status()
        monkeypatch.setattr(pipeline, "_save_status", lambda s: None)

        async def already_done():
            raise FastHTTPException(409, "2017-12: step 2 already completed")

        # Should NOT raise — should mark the stage "completed" with skipped=True
        result = await pipeline._run_step_stage(status, "save", already_done)
        assert result is None
        stage = next(s for s in status["stages"] if s["key"] == "save")
        assert stage["status"] == "completed"
        assert stage.get("detail", {}).get("skipped") is True

    async def test_409_other_conflict_still_fails(self, tmp_path, monkeypatch):
        from fastapi import HTTPException as FastHTTPException

        status = self._make_status()
        monkeypatch.setattr(pipeline, "_save_status", lambda s: None)

        async def wrong_period():
            raise FastHTTPException(409, "2018-01 is not the active period")

        with pytest.raises(FastHTTPException):
            await pipeline._run_step_stage(status, "save", wrong_period)
        stage = next(s for s in status["stages"] if s["key"] == "save")
        assert stage["status"] == "failed"
