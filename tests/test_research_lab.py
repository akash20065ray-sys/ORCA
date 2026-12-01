import sys
import os
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from fastapi.testclient import TestClient
from backend.main import app
from backend.services.grounding_verifier import grounding_verifier

client = TestClient(app)


def test_grounding_verifier_detects_hallucinations_and_indic_digits():
    evidence = {
        "current_weather": {"wave_height_m": 2.9, "wind_speed_kts": 26.0, "temperature_c": 28.4},
        "ocean_telemetry": {"sst_celsius": 28.9, "chlorophyll_mg_m3": 1.3},
        "risk_assessment": {"is_safe_to_sail": False, "overall_risk": "HIGH", "risk_score": 58, "safety_score": 42},
    }

    # 1. Clean Hindi/Devanagari response must verify at 100%
    clean_hi = grounding_verifier.verify_and_ground(
        "लहरें २.९ m और हवा २६ kts हैं। सुरक्षा स्कोर ४२/100 है। समुद्र खतरनाक है।",
        evidence,
    )
    assert clean_hi["verified"] is True
    assert clean_hi["grounding_score_pct"] == 100.0
    assert clean_hi["claims_checked"] >= 3

    # 2. Numeric distortion must be flagged & auto-corrected
    bad_num = grounding_verifier.verify_and_ground(
        "Current wave height is 0.6 m with gentle wind 8 kts.",
        evidence,
        enforce_correction=True,
    )
    assert bad_num["verified"] is False
    assert bad_num["auto_corrected"] is True
    assert "Verified Telemetry Grounding Correction" in bad_num["verified_text"]

    # 3. Safety polarity contradiction must be flagged & overridden
    bad_pol = grounding_verifier.verify_and_ground(
        "Conditions are safe to sail today with 2.9 m waves.",
        evidence,
        enforce_correction=True,
    )
    assert bad_pol["safety_polarity_consistent"] is False
    assert bad_pol["auto_corrected"] is True
    assert "Safety Override" in bad_pol["verified_text"]


def test_research_ocean_timeseries_and_route_ablation():
    res_ocean = client.get("/api/research/ocean-timeseries?port=kochi")
    assert res_ocean.status_code == 200
    ocean = res_ocean.json()
    assert ocean["window_days"] >= 5
    assert len(ocean["series"]) >= 5
    assert "mean_sst_c" in ocean["summary"]

    res_route = client.get("/api/research/route-ablation?origin=mumbai&destination=chennai&vessel_speed_knots=12")
    assert res_route.status_code == 200
    ablation = res_route.json()
    comp = ablation["ablation_comparison"]
    assert len(comp) == 3
    # Naive Mumbai->Chennai chord crosses peninsular India
    assert comp[0]["land_crossing_samples"] > 0
    assert comp[1]["land_crossing_samples"] == 0
    assert comp[2]["land_crossing_samples"] == 0


def test_research_live_benchmark_endpoint():
    res = client.post("/api/research/run-benchmark", json={"include_multilingual": False})
    assert res.status_code == 200
    data = res.json()
    assert data["live_pipeline_summary"]["queries_tested"] == 2
    assert data["hallucination_stress_summary"]["detection_rate_pct"] == 100.0
    assert len(data["pipeline_runs"]) == 2

    res_traces = client.get("/api/research/agent-telemetry")
    assert res_traces.status_code == 200
    assert res_traces.json()["total_recorded_runs"] >= 2
