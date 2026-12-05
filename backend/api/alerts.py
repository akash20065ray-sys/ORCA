from typing import Optional, Dict, Any, List
from fastapi import APIRouter, Query
from backend.data_connectors.advisories import marine_advisories_connector, ADVISORY_REGIONS
from backend.database.models import HazardAdvisory
from backend.utils.logger import logger

router = APIRouter(prefix="/api/alerts", tags=["Maritime Advisories & Port Signals"])

# Official IMD Port Danger Warning Signals (1 to 11) definition registry
IMD_PORT_SIGNALS_REGISTRY = [
    {
        "signal": 1,
        "name": "Cautionary Signal No. 1",
        "day_shape": "One Black Ball",
        "night_light": "One White Light over One Red Light",
        "meaning": "Distant system. Squally weather may set in. Port is not in direct imminent danger, but deep-sea crafts should exercise caution."
    },
    {
        "signal": 2,
        "name": "Warning Signal No. 2",
        "day_shape": "One Black Cone pointing upwards",
        "night_light": "One Red Light over One White Light",
        "meaning": "Disturbance has intensified into depression/cyclone. Vessels leaving port should exercise extreme caution."
    },
    {
        "signal": 3,
        "name": "Local Cautionary Signal No. 3",
        "day_shape": "One Black Ball over One Black Cone pointing upwards",
        "night_light": "Two White Lights vertically",
        "meaning": "Port itself is threatened by squally weather or gale-force gusts (wind speed 22-27 kts). Small crafts must remain in harbour."
    },
    {
        "signal": 4,
        "name": "Local Warning Signal No. 4",
        "day_shape": "One Black Cylinder",
        "night_light": "One Red Light over Two White Lights",
        "meaning": "Port threatened by cyclonic storm. Wind speed 28-33 kts. Total prohibition on artisanal boats leaving harbour."
    },
    {
        "signal": 5,
        "name": "Danger Signal No. 5",
        "day_shape": "One Black Cone pointing downwards",
        "night_light": "Two Red Lights vertically",
        "meaning": "Storm of slight/moderate intensity expected to cross coast keeping port to the south. Wind speed 34-47 kts."
    },
    {
        "signal": 6,
        "name": "Danger Signal No. 6",
        "day_shape": "One Black Cone pointing upwards",
        "night_light": "One White Light between Two Red Lights",
        "meaning": "Storm expected to cross coast keeping port to the north. Wind speed 34-47 kts. Serious danger to vessels."
    },
    {
        "signal": 7,
        "name": "Danger Signal No. 7",
        "day_shape": "Two Black Cones points together (Hourglass)",
        "night_light": "Two White Lights between Two Red Lights",
        "meaning": "Storm expected to cross directly over or very close to the port. Severe gale winds."
    },
    {
        "signal": 8,
        "name": "Great Danger Signal No. 8",
        "day_shape": "Two Black Cones base to base (Diamond)",
        "night_light": "Two Red Lights over One White Light",
        "meaning": "Very severe cyclonic storm expected to cross coast keeping port to the south. Hurricane winds (48-63 kts)."
    },
    {
        "signal": 9,
        "name": "Great Danger Signal No. 9",
        "day_shape": "One Black Cone pointing upwards over Black Ball",
        "night_light": "One White Light over Two Red Lights",
        "meaning": "Very severe cyclonic storm expected to cross coast keeping port to the north. Hurricane winds (48-63 kts)."
    },
    {
        "signal": 10,
        "name": "Great Danger Signal No. 10",
        "day_shape": "Two Black Cones points upwards",
        "night_light": "Three Red Lights vertically",
        "meaning": "Super cyclonic storm expected to cross directly over port. Catastrophic winds (> 64 kts). Complete harbour evacuation."
    },
    {
        "signal": 11,
        "name": "Failure of Communication Signal No. 11",
        "day_shape": "Two Black Balls vertically",
        "night_light": "One Red Light over One White Light over One Red Light",
        "meaning": "Communications with meteorological warning centre have failed. Local officer considers there is danger of bad weather."
    }
]

@router.get("/active")
async def get_active_marine_alerts(
    region: Optional[str] = Query(None, description="Filter by coastal region"),
    severity: Optional[str] = Query(None, description="Filter by severity: CRITICAL, WARNING, ADVISORY"),
    advisory_type: Optional[str] = Query(None, description="Filter by type: HIGH_WAVE, CYCLONE, SQUALL, LIGHTNING"),
    limit: Optional[int] = Query(20, description="Maximum number of alerts to return")
) -> Dict[str, Any]:
    """
    Returns active official ocean weather alerts from INCOIS and IMD:
    - High Wave & Swell Surge Bulletins (Kallakkadal)
    - IMD Squall & Convective Storm Advisories
    - Current Hoisted Port Danger Signals
    """
    all_hazards = marine_advisories_connector.fetch_data()
    
    filtered = []
    for h in all_hazards:
        h_dict = h.model_dump()
        
        # Region filter
        if region and region.lower() not in h.region.lower() and not any(region.lower() in z.lower() for z in h.affected_zones):
            continue
            
        # Severity filter
        h_sev = h.severity.value if hasattr(h.severity, "value") else str(h.severity)
        if severity and severity.upper() != h_sev.upper():
            continue
            
        # Type filter
        if advisory_type and advisory_type.upper() != h.advisory_type:
            continue
            
        filtered.append(h_dict)

    active_warning_count = sum(
        1 for a in filtered
        if not a.get("is_routine_bulletin") and not str(a.get("id", "")).startswith("ADV-GEN-")
    )

    return {
        "total_active_alerts": len(filtered),
        "active_warning_count": active_warning_count,
        "alerts": filtered[:limit],
        "monitoring_regions": [r["region"] for r in ADVISORY_REGIONS],
        "issuing_authorities": [
            "Open-Meteo Live Marine & Atmospheric Telemetry (IMD / INCOIS Thresholds)",
            "GDACS Northern Indian Ocean Tropical Cyclone Feed",
            "Indian Coast Guard (ICG Maritime Safety Broadcast)"
        ]
    }

_SIGNALS_CACHE: Dict[str, Any] = {"ts": 0.0, "data": None}


@router.get("/signals")
def get_port_warning_signals() -> Dict[str, Any]:
    """
    Returns the complete 11-stage IMD Port Warning Signal catalog
    together with live batched telemetry-derived signal status across 40+ Indian ports & fishing harbours.
    """
    import time
    import concurrent.futures
    import httpx
    from backend.data_connectors.base import get_shared_http_client
    from backend.data_connectors.open_meteo import open_meteo_connector
    from backend.utils.geo import COASTAL_PORT_REGISTRY

    now_ts = time.time()
    if _SIGNALS_CACHE["data"] is not None and (now_ts - float(_SIGNALS_CACHE["ts"])) < 600.0:
        return _SIGNALS_CACHE["data"]

    # Exclude generic duplicate alias keys & non-Indian ports when generating Indian state port signals
    excluded_keys = {"sassoon", "nhava sheva", "mormugao", "kozhikode", "thoothukudi", "vizag", "gulf of mannar", "sundarbans", "andaman", "colombo", "male", "kollam"}
    monitored_ports: List[Dict[str, Any]] = [
        {
            "id": k,
            "port": v["name"],
            "state": v["state"],
            "lat": float(v["lat"]),
            "lon": float(v["lon"]),
        }
        for k, v in COASTAL_PORT_REGISTRY.items()
        if k not in excluded_keys
    ]

    # Fetch live wind & wave conditions for ALL coastal ports in 2 batched concurrent Open-Meteo requests
    batch_size = 45
    winds_kts_all: List[Optional[float]] = [None] * len(monitored_ports)
    waves_m_all: List[Optional[float]] = [None] * len(monitored_ports)

    if time.time() >= getattr(open_meteo_connector, "_cooldown_until", 0.0):
        try:
            client = get_shared_http_client()
            timeout = httpx.Timeout(5.5, connect=2.5, read=4.5)
            for offset in range(0, len(monitored_ports), batch_size):
                chunk = monitored_ports[offset:offset + batch_size]
                lats = ",".join(str(p["lat"]) for p in chunk)
                lons = ",".join(str(p["lon"]) for p in chunk)
                with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
                    f_m = pool.submit(
                        client.get,
                        open_meteo_connector.marine_url,
                        params={"latitude": lats, "longitude": lons, "current": "wave_height", "timezone": "auto"},
                        timeout=timeout,
                    )
                    f_w = pool.submit(
                        client.get,
                        open_meteo_connector.weather_url,
                        params={"latitude": lats, "longitude": lons, "current": "wind_speed_10m", "timezone": "auto"},
                        timeout=timeout,
                    )
                    m_res = f_m.result()
                    w_res = f_w.result()
                m_list = (m_res.json() if isinstance(m_res.json(), list) else [m_res.json()]) if m_res.status_code == 200 else []
                w_list = (w_res.json() if isinstance(w_res.json(), list) else [w_res.json()]) if w_res.status_code == 200 else []
                for idx_c in range(len(chunk)):
                    g_idx = offset + idx_c
                    if idx_c < len(m_list):
                        wh = m_list[idx_c].get("current", {}).get("wave_height")
                        if wh is not None:
                            waves_m_all[g_idx] = round(float(wh), 2)
                    if idx_c < len(w_list):
                        wkmh = w_list[idx_c].get("current", {}).get("wind_speed_10m")
                        if wkmh is not None:
                            winds_kts_all[g_idx] = round(float(wkmh) * 0.539957, 1)
        except Exception as e:
            logger.warning(f"Batched port signals Open-Meteo call failed ({e}); using physics fallback.")

    active_ports_live: List[Dict[str, Any]] = []
    for i, p in enumerate(monitored_ports):
        w_kt = winds_kts_all[i]
        w_m = waves_m_all[i]
        is_live = w_kt is not None and w_m is not None
        if not is_live:
            cal_m, cal_w = open_meteo_connector._generate_calibrated_ocean_weather(p["lat"], p["lon"])
            w_m = round(float(cal_m.get("current", {}).get("wave_height") or 1.1), 2)
            w_kt = round(float(cal_w.get("current", {}).get("wind_speed_10m") or 14.0) * 0.539957, 1)

        wind_kts = float(w_kt or 0.0)
        wave_m = float(w_m or 0.0)
        if wind_kts >= 48 or wave_m >= 4.0:
            sig, status = 7, f"Danger: Severe squall/gale ({wind_kts:.1f} kts, {wave_m:.1f}m waves)"
        elif wind_kts >= 28 or wave_m >= 2.5:
            sig, status = 3, f"Local Cautionary: Squally winds ({wind_kts:.1f} kts, {wave_m:.1f}m waves)"
        elif wind_kts >= 17 or wave_m >= 1.8:
            sig, status = 2, f"Warning: Fresh breeze & wave surge ({wind_kts:.1f} kts, {wave_m:.1f}m waves)"
        else:
            sig, status = 1, f"Normal / Watch: {wind_kts:.1f} kts winds, {wave_m:.1f}m waves"

        active_ports_live.append({
            "id": p["id"],
            "port": p["port"],
            "state": p["state"],
            "hoisted_signal": sig,
            "wind_speed_kts": round(wind_kts, 1),
            "wave_height_m": round(wave_m, 2),
            "is_live": is_live,
            "status": status,
        })

    payload = {
        "system": "India Meteorological Department (IMD) Standard Maritime Port Warning Signal Code",
        "total_signals": len(IMD_PORT_SIGNALS_REGISTRY),
        "total_monitored_ports": len(active_ports_live),
        "signals": IMD_PORT_SIGNALS_REGISTRY,
        "active_ports_status": active_ports_live,
        "active_ports_sample": active_ports_live,
    }
    _SIGNALS_CACHE["ts"] = now_ts
    _SIGNALS_CACHE["data"] = payload
    return payload
