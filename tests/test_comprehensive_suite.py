import os
import sys
import pytest
from unittest.mock import patch

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))

from fastapi.testclient import TestClient
from backend.main import app
from backend.utils.geo import (
    COASTAL_PORT_REGISTRY,
    haversine_distance_km,
    km_to_nautical_miles,
    calculate_initial_compass_bearing,
    bearing_to_cardinal,
    resolve_location_name,
    find_nearest_port,
)
from backend.services.route_engine import (
    route_engine,
    MarineRouteEngine,
    _is_point_on_indian_mainland,
    _is_point_on_sri_lanka,
)
from backend.services.pfz_engine import pfz_engine
from backend.services.risk_engine import MarineRiskEngine
from backend.services.grounding_verifier import grounding_verifier
from backend.services.language_service import language_service, LanguageRegistry
from backend.agents.response_synthesis_agent import ResponseSynthesisAgent
from backend.data_connectors.gis_boundaries import gis_boundaries_connector
from backend.database.spatial_index import spatial_index
from backend.database.models import RiskLevel

client = TestClient(app)


def _offline_mock_env(pts):
    return [
        {
            "wave_height_m": 1.1,
            "swell_wave_m": 0.8,
            "wave_dir_deg": 240.0,
            "wind_kts": 10.0,
            "wind_dir_deg": 250.0,
            "curr_kts": 0.5,
            "curr_dir_deg": 180.0,
            "sst_c": 28.4,
            "hourly": [],
            "is_live": False,
        }
        for _ in pts
    ]


# =============================================================================
# 1. GEOSPATIAL, MAPS, PORTS & SPATIAL INDEX (32 TESTS)
# =============================================================================

@pytest.mark.parametrize("query,expected_substring", [
    ("kochi", "Cochin"),
    ("Cochin", "Cochin"),
    ("कोच्चि", "Cochin"),
    ("मुंबई", "Mumbai"),
    ("சென்னை", "Chennai"),
    ("ಮಂಗಳೂರು", "Mangalore"),
    ("கொச்சி", "Cochin"),
    ("kolkata", "Kolkata"),
    ("colombo", "Colombo"),
    ("tuticorin", "Tuticorin"),
    ("kandla", "Kandla"),
    ("port blair", "Port Blair"),
    ("veraval", "Veraval"),
    ("paradip", "Paradip"),
    ("10.5000, 75.8000", "Offshore Waypoint"),
])
def test_multilingual_port_resolution(query, expected_substring):
    res = resolve_location_name(query)
    assert res is not None
    assert expected_substring.lower() in res["name"].lower()
    assert -90 <= res["lat"] <= 90 and -180 <= res["lon"] <= 180


@pytest.mark.parametrize("p1,p2,expected_deg,expected_card", [
    ((10.0, 75.0), (11.0, 75.0), 0.0, "N"),
    ((10.0, 75.0), (10.0, 76.0), 90.0, "E"),
    ((10.0, 75.0), (9.0, 75.0), 180.0, "S"),
    ((10.0, 75.0), (10.0, 74.0), 270.0, "W"),
])
def test_bearing_and_cardinal_math(p1, p2, expected_deg, expected_card):
    deg = calculate_initial_compass_bearing(p1, p2)
    assert abs(deg - expected_deg) <= 1.0
    assert bearing_to_cardinal(deg) == expected_card


def test_haversine_symmetry_and_nm_conversion():
    d1 = haversine_distance_km(9.9656, 76.2425, 18.9438, 72.8389)
    d2 = haversine_distance_km(18.9438, 72.8389, 9.9656, 76.2425)
    assert d1 == pytest.approx(d2, rel=1e-6)
    assert 1000 < d1 < 1200
    assert km_to_nautical_miles(1.852) == pytest.approx(1.0, rel=1e-3)


def test_find_nearest_port():
    nearest, dist_km = find_nearest_port(9.97, 76.25)
    assert "Cochin" in nearest["name"]
    assert dist_km < 5.0


@pytest.mark.parametrize("lat,lon,on_india,on_sl", [
    (17.5, 76.0, True, False),   # Interior Deccan plateau
    (22.0, 71.0, True, False),   # Saurashtra interior
    (7.5, 80.5, False, True),    # Central Sri Lanka
    (9.12, 79.60, False, True),  # Adam's Bridge reef shoal
    (12.0, 72.0, False, False),  # Open Arabian Sea
    (12.0, 86.0, False, False),  # Open Bay of Bengal
])
def test_landmass_and_shoal_masks(lat, lon, on_india, on_sl):
    assert _is_point_on_indian_mainland(lat, lon) is on_india
    assert _is_point_on_sri_lanka(lat, lon) is on_sl


def test_gis_boundaries_and_spatial_index():
    zones = gis_boundaries_connector.fetch_data()
    assert len(zones) >= 5
    geojson = gis_boundaries_connector.get_all_zones_geojson()
    assert geojson["type"] == "FeatureCollection"
    assert len(geojson["features"]) == len(zones)
    nearby = spatial_index.find_nearby_zones(9.1, 79.15, radius_km=80.0)
    assert len(nearby) >= 1


def test_map_layers_symmetric_sst_grid_and_features():
    with patch("backend.data_connectors.ocean_sst_chl.ocean_sst_chl_connector.get_regional_grid") as mock_grid:
        mock_grid.return_value = [
            {"lat": 7.5 + i * 0.8, "lon": 73.7 + j * 0.8, "sst": 28.5, "chl": 0.9, "gradient": 0.03, "is_front": True, "is_live": True}
            for i in range(7) for j in range(7)
        ]
        res = client.get("/api/map/layers?center_lat=9.9656&center_lon=76.2425&radius_deg=2.5")
        assert res.status_code == 200
        body = res.json()
        assert len(body["ports"]["features"]) == len(COASTAL_PORT_REGISTRY)
        assert len(body["buoys"]["features"]) >= 5
        assert len(body["sst_grid"]) == 49
        assert len(body["gis_zones"]["features"]) >= 5


# =============================================================================
# 2. MARITIME ROUTE ENGINE & PHYSICS (22 TESTS)
# =============================================================================

@pytest.mark.parametrize("orig,dest", [
    ("mumbai", "goa"),
    ("goa", "kochi"),
    ("kandla", "mumbai"),
    ("veraval", "kochi"),
    ("kochi", "chennai"),
    ("mumbai", "chennai"),
    ("tuticorin", "chennai"),
    ("tuticorin", "colombo"),
    ("tuticorin", "port blair"),
    ("mumbai", "port blair"),
    ("visakhapatnam", "haldia"),
    ("chennai", "paradip"),
])
def test_indian_sea_corridors_zero_land_hits(orig, dest):
    o = resolve_location_name(orig)
    d = resolve_location_name(dest)
    with patch.object(MarineRouteEngine, "_fetch_live_track_environment", side_effect=_offline_mock_env):
        routes = route_engine.calculate_marine_routes(
            o["lat"], o["lon"], d["lat"], d["lon"], o["name"], d["name"], vessel_speed_knots=12.0
        )
    assert len(routes) == 2
    for r in routes:
        assert r.total_distance_nm > 10.0
        assert r.estimated_duration_hours > 0.5
        assert r.fuel_estimate_liters > 0.0
        wps = r.waypoints
        assert wps[1].bearing_degrees is not None
        assert wps[-1].eta_hours == pytest.approx(r.estimated_duration_hours, abs=0.2)
        for i in range(1, len(wps)):
            for f in (0.2, 0.35, 0.5, 0.65, 0.8):
                mlat = wps[i - 1].latitude + f * (wps[i].latitude - wps[i - 1].latitude)
                mlon = wps[i - 1].longitude + f * (wps[i].longitude - wps[i - 1].longitude)
                assert not _is_point_on_indian_mainland(mlat, mlon), f"Land hit on {orig}->{dest} at ({mlat}, {mlon})"
                assert not _is_point_on_sri_lanka(mlat, mlon), f"Sri Lanka/Adam's Bridge hit on {orig}->{dest} at ({mlat}, {mlon})"


def test_wind_leeway_sign_and_head_sea_drag_physics():
    pts = [("A", 12.0, 72.0), ("B", 13.0, 72.0)]  # Due North bearing 0°
    # Case 1: Wind FROM North (0° = headwind) & Wave FROM North (0° = head sea)
    head_env = [{
        "wave_height_m": 2.0, "swell_wave_m": 1.5, "wave_dir_deg": 0.0,
        "wind_kts": 25.0, "wind_dir_deg": 0.0, "curr_kts": 0.0, "curr_dir_deg": 0.0,
        "hourly": [], "is_live": True,
    } for _ in pts]
    # Case 2: Wind FROM South (180° = tailwind) & Wave FROM South (180° = following sea)
    tail_env = [{
        "wave_height_m": 2.0, "swell_wave_m": 1.5, "wave_dir_deg": 180.0,
        "wind_kts": 25.0, "wind_dir_deg": 180.0, "curr_kts": 0.0, "curr_dir_deg": 0.0,
        "hourly": [], "is_live": True,
    } for _ in pts]

    _, nm_h, dur_h, fuel_h, _, _, _ = MarineRouteEngine._evaluate_route_physics(pts, head_env, 12.0, 3.2)
    _, nm_t, dur_t, fuel_t, _, _, _ = MarineRouteEngine._evaluate_route_physics(pts, tail_env, 12.0, 3.2)
    assert nm_h == nm_t
    assert dur_h > dur_t      # Headwind must slow vessel down vs tailwind
    assert fuel_h > fuel_t    # Head sea + longer duration must burn more fuel


def test_draft_scaling_and_reverse_and_same_port():
    with patch.object(MarineRouteEngine, "_fetch_live_track_environment", side_effect=_offline_mock_env):
        light = route_engine.calculate_marine_routes(18.9438, 72.8389, 15.4187, 73.8010, "Mumbai", "Goa", 12.0, vessel_draft_meters=2.0)
        heavy = route_engine.calculate_marine_routes(18.9438, 72.8389, 15.4187, 73.8010, "Mumbai", "Goa", 12.0, vessel_draft_meters=8.0)
        assert heavy[0].fuel_estimate_liters > light[0].fuel_estimate_liters

        same = route_engine.calculate_marine_routes(9.9656, 76.2425, 9.9656, 76.2425, "Kochi", "Kochi", 12.0)
        assert same[0].total_distance_nm == 0.0
        assert same[1].fuel_estimate_liters == 0.0

        res_rev = client.post("/api/routes/reverse", json={"origin": "Mumbai", "destination": "Goa", "vessel_speed_knots": 12.0, "vessel_draft_meters": 4.0})
        assert res_rev.status_code == 200
        assert len(res_rev.json()) == 2


def test_bravo_not_artificially_clamped_above_alpha():
    with patch.object(MarineRouteEngine, "_fetch_live_track_environment") as mock_env:
        def _side(pts):
            is_bravo = any(lon < 72.3 for _, _, lon in pts)
            wave = 3.5 if is_bravo else 0.7
            return [{
                "wave_height_m": wave, "swell_wave_m": wave, "wave_dir_deg": 240.0,
                "wind_kts": 32.0 if is_bravo else 8.0, "wind_dir_deg": 250.0,
                "curr_kts": 0.4, "curr_dir_deg": 180.0, "hourly": [], "is_live": True,
            } for _ in pts]
        mock_env.side_effect = _side
        routes = route_engine.calculate_marine_routes(18.9438, 72.8389, 15.4187, 73.8010, "Mumbai", "Goa")
        assert routes[0].safety_score > routes[1].safety_score
        assert "RECOMMENDED" in routes[0].recommendation_verdict


# =============================================================================
# 3. PFZ ENGINE, WEATHER, SAFETY, EMERGENCY & RESEARCH (24 TESTS)
# =============================================================================

@pytest.mark.parametrize("port,craft,max_nm", [
    ("kochi", "artisanal", 16.0),
    ("mumbai", "artisanal", 16.0),
    ("chennai", "artisanal", 16.0),
    ("veraval", "mechanized", 85.0),
    ("paradip", "mechanized", 85.0),
])
def test_pfz_range_open_water_and_math(port, craft, max_nm):
    p = resolve_location_name(port)
    fake_wx = {"current": {"wave_height_m": 0.6, "wind_speed_kts": 9.0, "surface_pressure_hpa": 1012.0, "swell_wave_height_m": 0.5, "wave_period_s": 6.0}, "is_live": True}
    with patch("backend.services.pfz_engine.open_meteo_connector.fetch_data", return_value=fake_wx), \
         patch("backend.services.pfz_engine.ocean_sst_chl_connector.scan_offshore_candidates") as mock_scan:
        mock_scan.side_effect = lambda coords: [
            {
                "latitude": lat, "longitude": lon, "sst_celsius": 28.5,
                "sst_gradient_deg_km": 0.035, "sst_gradient_deg_10km": 0.35,
                "chlorophyll_mg_m3": 1.65, "current_velocity_ms": 0.3,
                "current_direction_deg": 190.0, "wave_height_m": 0.6,
                "swell_wave_m": 0.5, "wave_period_s": 6.0,
                "wind_speed_kts": 9.0, "pressure_hpa": 1012.0,
                "is_live_sst": True, "is_live_chlorophyll": True, "is_live_weather": True,
                "chlorophyll_dataset": "noaacwNPPN20S3ASCIDINEOFDaily", "chlorophyll_timestamp": "2026-12-01T00:00:00Z",
            }
            for lat, lon in coords
        ]
        zones = pfz_engine.generate_pfz_advisories(p["lat"], p["lon"], p["name"], craft_filter=craft)
    assert len(zones) == 4
    for z in zones:
        assert z.distance_nm <= max_nm
        assert not _is_point_on_indian_mainland(z.latitude, z.longitude)
        assert not _is_point_on_sri_lanka(z.latitude, z.longitude)
        cf = z.calculation_factors
        assert cf["direct_voyage_cost_inr"] == cf["total_fuel_cost_inr"] + cf["overhead_provisions_inr"]
        assert cf["total_operating_cost_inr"] == cf["direct_voyage_cost_inr"] + cf["crew_share_inr"]
        assert cf["net_roi_inr"] == cf["gross_catch_value_inr"] - cf["total_operating_cost_inr"]


def test_pfz_all_and_local_fishermen_endpoints():
    r_all = client.get("/api/pfz/all")
    r_loc = client.get("/api/pfz/local-fishermen?craft_type=artisanal")
    assert r_all.status_code == 200 and len(r_all.json()["zones"]) >= 1
    assert r_loc.status_code == 200 and len(r_loc.json()["zones"]) >= 1


@pytest.mark.parametrize("wave_m,wind_kts,vessel,expected_safe", [
    (0.5, 8.0, "artisanal_fishing_craft", True),
    (2.4, 24.0, "artisanal_fishing_craft", False),
    (4.2, 38.0, "deep_sea_trawler", False),
    (1.2, 12.0, "deep_sea_trawler", True),
])
def test_risk_engine_thresholds(wave_m, wind_kts, vessel, expected_safe):
    res = MarineRiskEngine.evaluate_risk(
        wave_height_m=wave_m, swell_wave_m=wave_m * 0.8,
        wind_speed_kts=wind_kts, wind_gusts_kts=wind_kts + 4.0,
        active_hazards=[], is_restricted_zone=False, vessel_type=vessel,
    )
    assert res.is_safe_to_sail is expected_safe
    assert res.safety_score == 100 - res.risk_score


def test_safety_and_alerts_and_emergency_apis():
    r_saf = client.get("/api/safety/assess?port_name=kochi&vessel_type=artisanal_fishing_craft")
    assert r_saf.status_code == 200
    assert 0 <= r_saf.json()["safety_score"] <= 100

    r_al = client.get("/api/alerts/active")
    assert r_al.status_code == 200
    assert "alerts" in r_al.json()

    r_sig = client.get("/api/alerts/signals")
    assert r_sig.status_code == 200
    assert r_sig.json()["total_signals"] == 11

    r_em = client.get("/api/emergency/nearest-contacts?lat=9.9656&lon=76.2425")
    assert r_em.status_code == 200 and "Kochi" in r_em.json()["nearest_mrcc"]["name"]

    r_sos = client.post("/api/emergency/distress", json={
        "latitude": 9.9656, "longitude": 76.2425, "crew_count": 4,
        "distress_type": "ENGINE_FAILURE_DRIFT", "target_recipient": "MRCC",
    })
    assert r_sos.status_code == 200
    tok = r_sos.json()["dispatch_token"]
    assert "MAYDAY" in r_sos.json()["voice_mayday_script"]
    assert client.get(f"/api/emergency/status/{tok}").status_code == 200
    assert client.post(f"/api/emergency/cancel/{tok}").status_code == 200


def test_grounding_verifier_detects_drift():
    evidence = {"current_weather": {"wave_height_m": 1.1, "wind_speed_kts": 10.0}, "risk_assessment": {"is_safe_to_sail": True}}
    ok = grounding_verifier.verify_and_ground("Wave height is 1.1 m and wind is 10.0 kts. Safe to sail.", evidence)
    bad = grounding_verifier.verify_and_ground("Wave height is 4.8 m and wind is 42.0 kts. Safe to sail.", evidence, enforce_correction=True)
    assert ok["verified"] is True
    assert bad["verified"] is False
    assert bad["auto_corrected"] is True


# =============================================================================
# 4. LANGUAGE DETECTION, REGIONAL INDIA & MULTI-TURN CHATBOT (40+ TESTS)
# =============================================================================

@pytest.mark.parametrize("text,expected_code", [
    ("What is the wave height near Kochi?", "en"),
    ("मुंबई के पास समुद्र में लहरें कैसी हैं?", "hi"),
    ("रत्नागिरी बंदराजवळ लाटांची उंची किती आहे?", "mr"),
    ("गोयां लागीं दर्यांत हवामान बरें आसा?", "kok"),
    ("சென்னை கடற்கரையில் இன்று மீன்பிடிக்க செல்லலாமா?", "ta"),
    ("കൊച്ചി തീരത്ത് തിരമാലകളുടെ ഉയരം എത്രയാണ്?", "ml"),
    ("విశాఖపట్నం వద్ద సముద్ర అలల ఎత్తు ఎంత?", "te"),
    ("ಮಂಗಳೂರು ಕರಾವಳಿಯಲ್ಲಿ ಇಂದು ಸಮುದ್ರ ಹೇಗಿದೆ?", "kn"),
    ("વેરાવળ બંદર નજીક દરિયાઈ મોજાંની ઊંચાઈ કેટલી છે?", "gu"),
    ("কলকাতা উপকূলে আজ আবহাওয়া কেমন?", "bn"),
    ("অসমৰ ওচৰত সাগৰৰ বতাহ কিমান?", "as"),
    ("ପାରାଦୀପ ବନ୍ଦର ନିକଟରେ ତରଙ୍ଗ ଉଚ୍ଚତା କେତେ?", "or"),
    ("ਸਮੁੰਦਰ ਵਿੱਚ ਲਹਿਰਾਂ ਦੀ ਉਚਾਈ ਕਿੰਨੀ ਹੈ?", "pa"),
    ("سمندر میں لہروں کی اونچائی کتنی ہے؟", "ur"),
    ("का हाल बा, आज मछरी पकड़े जा सकत बानी?", "bho"),
    ("केना अछि आइ समुद्रक मौसम?", "mai"),
    ("समुद्री मौसम कस्तो छ आज?", "ne"),
    ("ꯈꯨꯔꯨꯝꯖꯔꯤ, ꯃꯅꯤꯄꯨꯔꯤ", "mni"),
    ("ᱥᱟᱱᱛᱟᱲᱤ ᱥᱟᱜᱚᱨ", "sat"),
    ("Aaj Mumbai ke paas wave height kitni hai?", "hinglish"),
    ("vanakkam", "ta"),
    ("namaskara hegiddira", "kn"),
    ("kem cho majama", "gu"),
    ("nomoshkar kemon achen", "bn"),
    ("sat sri akal tusi kiven ho", "pa"),
    ("khurumjari", "mni"),
    ("Please answer in Tulu", "tcy"),
    ("Reply in Bhojpuri please", "bho"),
    ("Answer in Santali", "sat"),
])
def test_indian_regional_language_detection(text, expected_code):
    det, conf = language_service.detect_language(text)
    assert det == expected_code
    assert conf > 0.5


@pytest.mark.parametrize("text,is_std_en", [
    ("What about tomorrow?", True),
    ("Is it safe to sail now?", True),
    ("Tell me wind speed near Mumbai", True),
    ("how high are the waves?", True),
    ("aaj mausam kaisa hai", False),
    ("latanchi unchi kiti ahe", False),
    ("kadalda alengal yedde unda", False),
    ("नमस्ते", False),
])
def test_looks_like_standard_english(text, is_std_en):
    assert language_service.looks_like_standard_english(text) is is_std_en


@pytest.mark.parametrize("code", [
    "en", "hi", "mr", "kok", "ta", "te", "kn", "ml", "gu", "bn", "as", "or",
    "pa", "ur", "sa", "ne", "bho", "mai", "raj", "doi", "tcy", "ks", "sd", "mni", "sat", "hinglish"
])
def test_language_registry_and_normalization(code):
    assert code in LanguageRegistry.LANGUAGES
    assert language_service.normalize_language_code(code) == code


def test_chat_languages_sessions_and_voice_guards():
    r_langs = client.get("/api/chat/languages")
    assert r_langs.status_code == 200
    assert r_langs.json()["total_languages"] >= 26

    r_empty = client.post("/api/chat", json={"query": "   "})
    assert r_empty.status_code == 400

    r_tr_empty = client.post("/api/chat/transcribe", json={"audio_base64": ""})
    assert r_tr_empty.status_code == 400

    r_new = client.post("/api/chat/sessions?title=TestSession")
    assert r_new.status_code == 200
    sid = r_new.json()["session_id"]
    assert client.get(f"/api/chat/sessions/{sid}").status_code == 200
    assert client.delete(f"/api/chat/sessions/{sid}").status_code == 200


def test_response_synthesis_hindi_to_english_to_regional_switch():
    agent = ResponseSynthesisAgent()
    hi_hist = [
        {"role": "user", "content": "नमस्ते, मुंबई के पास समुद्र में लहरें कैसी हैं?"},
        {"role": "assistant", "content": "मुंबई के पास लहरों की ऊंचाई 0.5 मीटर है और मौसम सुरक्षित है।"},
    ]
    # Even if PlanningAgent accidentally suggests 'hi' from history, clean English turn MUST stay 'en'
    plan_from_hist = {"intent": "greeting", "detected_language": {"code": "hi", "name": "Hindi"}}
    with patch("backend.utils.llm_client.llm_client.is_available", return_value=False):
        res_en = agent.synthesize("Hello, what can you do?", plan_from_hist, {}, language="auto", chat_history=hi_hist)
        assert res_en["detected_language"] == "en"
        assert "Welcome aboard" in res_en["synthesized_text"]
        assert not any(0x0900 <= ord(c) <= 0x097F for c in res_en["synthesized_text"])

        res_mr = agent.synthesize("नमस्कार, लाटांची उंची किती आहे?", {"intent": "greeting"}, {}, language="auto", chat_history=hi_hist)
        assert res_mr["detected_language"] == "mr"
        assert any(0x0900 <= ord(c) <= 0x097F for c in res_mr["synthesized_text"])

        res_hi = agent.synthesize("नमस्ते, आप क्या कर सकते हैं?", {"intent": "greeting"}, {}, language="auto", chat_history=hi_hist)
        assert res_hi["detected_language"] == "hi"


def test_ui_root_and_pwa_endpoints():
    assert client.get("/").status_code == 200
    assert client.get("/manifest.json").status_code == 200
    assert client.get("/sw.js").status_code == 200
    assert client.get("/api/health").status_code == 200


@pytest.mark.parametrize("city,lat,lon", [
    ("Pune", 18.5204, 73.8567),
    ("Nagpur", 21.1458, 79.0882),
    ("Bengaluru", 12.9716, 77.5946),
    ("Delhi", 28.6139, 77.2090),
    ("Rajkot", 22.3039, 70.8022),
    ("Kandy_SriLanka", 7.2906, 80.6337),
])
def test_pfz_rejects_deep_inland_with_nearest_harbour(city, lat, lon):
    res = client.get(f"/api/pfz/forecast?lat={lat}&lon={lon}")
    assert res.status_code == 400, f"Expected 400 for inland {city}, got {res.status_code}"
    detail = res.json()["detail"]
    assert detail["error"] == "inland_location"
    nh = detail["nearest_harbour"]
    assert nh["id"] and nh["name"] and nh["distance_km"] > 20.0


def test_all_58_weather_safety_hubs_and_fishing_harbours_resolve_offshore():
    import os
    import re
    ports_js_path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "frontend", "src", "data", "ports.js")
    text = open(ports_js_path, encoding="utf-8").read()
    section_ids = {"fish": [], "comm": [], "add": []}
    mode = None
    for line in text.splitlines():
        if "export const FISHING_HARBOURS" in line:
            mode = "fish"
        elif "export const COMMERCIAL_PORTS" in line:
            mode = "comm"
        elif "const ADDITIONAL_INDIAN_PORTS" in line:
            mode = "add"
        elif line.strip() == "];":
            mode = None
        elif mode and "id:" in line:
            m = re.search(r"id:\s*'([^']+)'", line)
            if m:
                section_ids[mode].append(m.group(1))

    comm_keep = {"kandla", "mundra", "nhava sheva", "goa", "ennore", "haldia", "kolkata", "port blair", "vizhinjam_port"}
    weather_safety_hubs = list(dict.fromkeys(
        section_ids["fish"]
        + [i for i in section_ids["comm"] if i in comm_keep]
        + section_ids["add"]
    ))
    assert len(weather_safety_hubs) == 58
    for hid in weather_safety_hubs:
        assert resolve_location_name(hid) is not None, f"Hub '{hid}' failed backend resolve_location_name"

    with patch("backend.services.pfz_engine.open_meteo_connector.fetch_data", return_value={"current": {"wave_height_m": 1.0, "wind_speed_kts": 9.0, "swell_wave_height_m": 0.7, "wave_period_s": 7.0, "pressure_hpa": 1011.0, "weather_description": "Clear"}, "is_live": False}), \
         patch("backend.services.pfz_engine.ocean_sst_chl_connector.scan_offshore_candidates") as mock_scan:
        mock_scan.side_effect = lambda coords: [
            {
                "latitude": lat, "longitude": lon, "sst_celsius": 28.5,
                "sst_gradient_deg_km": 0.03, "sst_gradient_deg_10km": 0.30,
                "chlorophyll_mg_m3": 1.4, "current_velocity_ms": 0.3,
                "current_direction_deg": 190.0, "wave_height_m": 1.0,
                "swell_wave_m": 0.7, "wave_period_s": 7.0,
                "wind_speed_kts": 9.0, "pressure_hpa": 1011.0,
                "is_live_sst": True, "is_live_chlorophyll": True, "is_live_weather": True,
                "chlorophyll_dataset": "noaacwNPPN20S3ASCIDINEOFDaily", "chlorophyll_timestamp": "2026-12-01T00:00:00Z",
            }
            for lat, lon in coords
        ]
        for hid in section_ids["fish"] + ["konkan_beach"]:
            p = {"lat": 17.40, "lon": 73.22, "name": "Konkan Beach"} if hid == "konkan_beach" else resolve_location_name(hid)
            zones = pfz_engine.generate_pfz_advisories(p["lat"], p["lon"], p["name"], craft_filter="artisanal")
            assert len(zones) >= 1, f"Missing PFZ zones for {hid}"
            for z in zones:
                assert not _is_point_on_indian_mainland(z.latitude, z.longitude), f"Land PFZ on India for {hid}"
                assert not _is_point_on_sri_lanka(z.latitude, z.longitude), f"Land PFZ on SL for {hid}"
