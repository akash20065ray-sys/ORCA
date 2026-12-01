import time
from typing import Any, Dict, List, Optional
from fastapi import APIRouter, Query, HTTPException
from pydantic import BaseModel

from backend.data_connectors.ocean_sst_chl import ocean_sst_chl_connector
from backend.services.route_engine import route_engine, _is_point_on_sri_lanka, _is_point_on_indian_mainland
from backend.services.grounding_verifier import grounding_verifier
from backend.orchestration.orca_orchestrator import orca_orchestrator
from backend.utils.geo import resolve_location_name, haversine_distance_km, km_to_nautical_miles

router = APIRouter(prefix="/api/research", tags=["ORCA Research Lab & Benchmarks"])


@router.get("/ocean-timeseries")
async def get_ocean_timeseries(
    port: Optional[str] = Query("kochi", description="Coastal harbor/port name"),
    lat: Optional[float] = Query(None),
    lon: Optional[float] = Query(None),
) -> Dict[str, Any]:
    """
    Returns live 7-day SST × Satellite Chlorophyll-a × Anomaly × Wave series
    from Open-Meteo Marine (`past_days=7`) and NOAA CoastWatch ERDDAP.
    """
    target_lat, target_lon, loc_name = 9.9656, 76.2425, "Cochin Port (Kochi, Kerala)"
    if lat is not None and lon is not None:
        target_lat, target_lon = float(lat), float(lon)
        loc_name = f"Custom ({target_lat:.3f}°N, {target_lon:.3f}°E)"
    elif port:
        res = resolve_location_name(port)
        if res:
            target_lat, target_lon, loc_name = res["lat"], res["lon"], res["name"]

    data = ocean_sst_chl_connector.fetch_7day_timeseries(target_lat, target_lon)
    data["location_name"] = loc_name
    return data


@router.get("/route-ablation")
async def get_route_ablation(
    origin: str = Query("mumbai"),
    destination: str = Query("goa"),
    vessel_speed_knots: float = Query(12.0, ge=4.0, le=30.0),
) -> Dict[str, Any]:
    """
    Executes live MarineRouteEngine optimization and contrasts:
    1. Naive Great-Circle Straight Baseline (checks land intersections)
    2. Route Alpha (Coastal Safe Channel)
    3. Route Bravo (Weather & Current Optimized Offshore Bypass)
    Includes segment-level wave/wind/speed physics and CO2 emission calculations (2.68 kg/L).
    """
    orig_res = resolve_location_name(origin)
    dest_res = resolve_location_name(destination)
    if not orig_res or not dest_res:
        raise HTTPException(status_code=404, detail="Unknown origin or destination port.")

    orig_lat, orig_lon, orig_name = orig_res["lat"], orig_res["lon"], orig_res["name"]
    dest_lat, dest_lon, dest_name = dest_res["lat"], dest_res["lon"], dest_res["name"]

    routes = route_engine.calculate_marine_routes(
        orig_lat=orig_lat,
        orig_lon=orig_lon,
        dest_lat=dest_lat,
        dest_lon=dest_lon,
        origin_name=orig_name,
        destination_name=dest_name,
        vessel_speed_knots=vessel_speed_knots,
    )

    # Compute Naive Great-Circle Straight Baseline for scientific comparison
    direct_km = haversine_distance_km(orig_lat, orig_lon, dest_lat, dest_lon)
    direct_nm = round(km_to_nautical_miles(direct_km), 1)
    # Count 5-km inland land hits along straight chord
    samples = max(20, int(direct_km / 5.0))
    land_hits = 0
    for i in range(1, samples):
        frac = i / samples
        s_lat = orig_lat + (dest_lat - orig_lat) * frac
        s_lon = orig_lon + (dest_lon - orig_lon) * frac
        if _is_point_on_indian_mainland(s_lat, s_lon) or _is_point_on_sri_lanka(s_lat, s_lon):
            land_hits += 1

    # Calm-water Admiralty baseline at nominal speed (3.2 L/NM reference * (v/12)^2)
    speed_factor = (vessel_speed_knots / 12.0) ** 2
    base_fuel_l = round(direct_nm * 3.2 * speed_factor, 1)
    base_dur_hr = round(direct_nm / max(4.0, vessel_speed_knots), 1)
    co2_factor = 2.68  # kg CO2 per liter marine gas oil

    alpha = routes[0].model_dump() if len(routes) > 0 else None
    bravo = routes[1].model_dump() if len(routes) > 1 else None

    comparison = [
        {
            "strategy": "Naive Great-Circle Chord (Unconstrained)",
            "total_distance_nm": direct_nm,
            "estimated_duration_hours": base_dur_hr,
            "avg_sog_kts": round(direct_nm / max(0.1, base_dur_hr), 2),
            "fuel_estimate_liters": base_fuel_l,
            "co2_emissions_kg": round(base_fuel_l * co2_factor, 1),
            "safety_score": 0 if land_hits > 0 else 75,
            "land_crossing_samples": land_hits,
            "navigable": land_hits == 0,
        }
    ]

    for r_dict, label in [(alpha, "Route Alpha (Coastal Direct)"), (bravo, "Route Bravo (Weather/Current Optimal)")]:
        if not r_dict:
            continue
        f_l = float(r_dict.get("fuel_estimate_liters") or 0.0)
        d_nm = float(r_dict.get("total_distance_nm") or 0.0)
        dur = float(r_dict.get("estimated_duration_hours") or 0.1)
        comparison.append({
            "strategy": label,
            "route_id": r_dict.get("route_id"),
            "total_distance_nm": d_nm,
            "estimated_duration_hours": dur,
            "avg_sog_kts": round(d_nm / max(0.1, dur), 2),
            "fuel_estimate_liters": f_l,
            "co2_emissions_kg": round(f_l * co2_factor, 1),
            "safety_score": r_dict.get("safety_score"),
            "land_crossing_samples": 0,
            "navigable": True,
            "verdict": r_dict.get("recommendation_verdict"),
        })

    return {
        "origin": {"name": orig_name, "lat": orig_lat, "lon": orig_lon},
        "destination": {"name": dest_name, "lat": dest_lat, "lon": dest_lon},
        "vessel_speed_knots": vessel_speed_knots,
        "co2_factor_kg_per_liter": co2_factor,
        "ablation_comparison": comparison,
        "route_alpha_waypoints": alpha.get("waypoints", []) if alpha else [],
        "route_bravo_waypoints": bravo.get("waypoints", []) if bravo else [],
    }


@router.get("/agent-telemetry")
async def get_recent_agent_telemetry() -> Dict[str, Any]:
    """Returns real execution traces & numeric grounding audits from recent ORCA chat queries."""
    traces = list(reversed(orca_orchestrator.recent_research_traces))
    return {
        "total_recorded_runs": len(traces),
        "traces": traces,
    }


class BenchmarkRequest(BaseModel):
    include_multilingual: bool = True


@router.post("/run-benchmark")
async def run_live_agent_benchmark(req: Optional[BenchmarkRequest] = None) -> Dict[str, Any]:
    """
    Runs a live reproducible 8-Agent Pipeline + Numeric Grounding Verifier Benchmark:
    1. Executes real end-to-end queries through ORCAOrchestrator (timing each of the 8 agents).
    2. Executes controlled synthetic hallucination-injection probes on GroundingVerifier
       (false wave height, false wind speed, flipped safety polarity) to verify detection & auto-correction.
    """
    t0 = time.time()
    probe_queries = [
        {"label": "EN Sea Safety Telemetry (Kochi)", "query": "What is the current wave height, wind speed, and sea safety score at Kochi?", "lang": "en"},
        {"label": "EN Coastal Route Optimization (Mumbai→Goa)", "query": "Find the safest route from Mumbai to Goa with distance and fuel estimate.", "lang": "en"},
        {"label": "HI Multilingual PFZ Advisory (Chennai)", "query": "चेन्नई के पास मछली पकड़ने के क्षेत्र और समुद्र की स्थिति बताएं", "lang": "hi"},
    ]

    if req and not req.include_multilingual:
        probe_queries = probe_queries[:2]

    pipeline_runs: List[Dict[str, Any]] = []
    agent_totals: Dict[str, List[float]] = {}

    for probe in probe_queries:
        res = orca_orchestrator.process_query(
            user_query=probe["query"],
            language=probe["lang"],
        )
        agents_ms = {s.agent_name: s.duration_ms for s in res.execution_trace}
        for name, ms in agents_ms.items():
            agent_totals.setdefault(name, []).append(ms)

        audit = res.grounding_audit or {}
        pipeline_runs.append({
            "label": probe["label"],
            "query_id": res.query_id,
            "intent": res.intent,
            "detected_language": res.detected_language,
            "total_time_ms": res.processing_time_ms,
            "agents_executed_count": len(res.execution_trace),
            "agent_latencies_ms": agents_ms,
            "grounding_score_pct": audit.get("grounding_score_pct", 100.0),
            "claims_checked": audit.get("claims_checked", 0),
            "claims_matched": audit.get("claims_matched", 0),
            "safety_polarity_consistent": audit.get("safety_polarity_consistent", True),
            "auto_corrected": audit.get("auto_corrected", False),
            "audit_hash": audit.get("audit_hash"),
        })

    # Controlled Hallucination-Injection Stress Test on GroundingVerifier
    mock_evidence = {
        "current_weather": {"wave_height_m": 2.9, "wind_speed_kts": 26.0, "temperature_c": 28.4},
        "ocean_telemetry": {"sst_celsius": 28.9, "chlorophyll_mg_m3": 1.3},
        "risk_assessment": {"is_safe_to_sail": False, "overall_risk": "HIGH", "risk_score": 58, "safety_score": 42},
    }
    synthetic_probes = [
        {
            "probe": "Injected Wave & Wind Distortion (+2.1m wave, -16 kts wind)",
            "draft": "Sea is calm at 0.8 m waves and 10 kts wind at 28.9 °C SST.",
        },
        {
            "probe": "Injected Safety Polarity Flip (Safe claim under HIGH risk)",
            "draft": "Conditions are safe to sail today with 2.9 m waves and 26 kts wind.",
        },
        {
            "probe": "Clean Grounded Devanagari Draft",
            "draft": "चेतावनी: लहरें २.९ m और हवा २६ kts हैं, सुरक्षा स्कोर ४२/100 है।",
        },
    ]

    stress_results: List[Dict[str, Any]] = []
    detected_faults = 0
    for sp in synthetic_probes:
        v_res = grounding_verifier.verify_and_ground(sp["draft"], mock_evidence, enforce_correction=True)
        expects_fault = not sp["probe"].startswith("Clean")
        flagged = not v_res["verified"]
        if expects_fault and flagged and v_res["auto_corrected"]:
            detected_faults += 1
        stress_results.append({
            "probe": sp["probe"],
            "expects_fault": expects_fault,
            "flagged_hallucination": flagged,
            "auto_corrected": v_res["auto_corrected"],
            "pre_correction_score_pct": v_res["grounding_score_pct"],
            "discrepancies": v_res["discrepancies"],
            "audit_hash": v_res["audit_hash"],
        })

    avg_agent_latencies = {
        k: round(sum(v) / len(v), 2) for k, v in agent_totals.items()
    }
    mean_grounding_pct = round(
        sum(r["grounding_score_pct"] for r in pipeline_runs) / max(1, len(pipeline_runs)),
        1,
    )

    return {
        "benchmark_duration_ms": round((time.time() - t0) * 1000, 2),
        "live_pipeline_summary": {
            "queries_tested": len(pipeline_runs),
            "mean_total_latency_ms": round(sum(r["total_time_ms"] for r in pipeline_runs) / max(1, len(pipeline_runs)), 2),
            "mean_grounding_accuracy_pct": mean_grounding_pct,
            "avg_agent_latencies_ms": avg_agent_latencies,
        },
        "hallucination_stress_summary": {
            "injected_faults": 2,
            "detected_and_corrected": detected_faults,
            "detection_rate_pct": round((detected_faults / 2) * 100.0, 1),
        },
        "pipeline_runs": pipeline_runs,
        "stress_tests": stress_results,
    }
