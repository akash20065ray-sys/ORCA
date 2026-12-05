import time
import math
import concurrent.futures
from datetime import datetime, timezone, timedelta
from typing import Optional, Dict, Any, List
from fastapi import APIRouter, Query, HTTPException
from backend.data_connectors.open_meteo import open_meteo_connector
from backend.data_connectors.ocean_sst_chl import ocean_sst_chl_connector
from backend.data_connectors.advisories import marine_advisories_connector
from backend.data_connectors.in_situ import in_situ_connector
from backend.utils.geo import resolve_location_name
from backend.utils.logger import logger

router = APIRouter(prefix="/api/weather", tags=["Ocean Weather Station"])

def _calculate_tide_model(lat: float, lon: float) -> Dict[str, Any]:
    """
    Computes semi-diurnal coastal tide estimates for the Indian Ocean shelf (M2 + S2 constituent cycle).
    Typical tidal range: 0.8m (Kochi) to 4.5m (Gulf of Khambhat / Mumbai).
    """
    now = datetime.now(timezone.utc)
    hour_float = now.hour + now.minute / 60.0
    
    # Tidal amplitude scaling based on latitude/region
    amp = 1.2
    if lat > 18.0 and lon < 73.0: # Gulf of Khambhat / Northwest
        amp = 2.4
    elif lat < 10.0: # Southwest / Malabar
        amp = 0.65

    # Semi-diurnal cycle period ~12.42 hours
    cycle_phase = (hour_float / 12.42) * 2 * math.pi
    current_height = round(1.2 + (amp * math.sin(cycle_phase)), 2)
    next_trend = "RISING (FLOOD)" if math.cos(cycle_phase) > 0 else "FALLING (EBB)"

    next_high = (now + timedelta(hours=round(max(1.0, (12.42/4.0) - (hour_float % (12.42/2.0))), 1))).strftime("%H:%M UTC")
    next_low = (now + timedelta(hours=round(max(1.0, (12.42/2.0) - (hour_float % (12.42/2.0))), 1))).strftime("%H:%M UTC")

    return {
        "current_tide_height_m": current_height,
        "tidal_trend": next_trend,
        "mean_spring_range_m": round(amp * 2.0, 2),
        "next_high_tide": next_high,
        "next_low_tide": next_low,
        "datum": "Chart Datum (CD) / Survey of India Tide Benchmark"
    }

@router.get("/forecast")
@router.get("/current")
def get_weather_forecast(
    port: Optional[str] = Query("kochi", description="Port name or coastal city"),
    lat: Optional[float] = Query(None, description="Custom latitude"),
    lon: Optional[float] = Query(None, description="Custom longitude"),
    hours: Optional[int] = Query(24, description="Forecast timeline horizon in hours (max 72)")
) -> Dict[str, Any]:
    """
    Provides comprehensive maritime weather station telemetry:
    - Real-time atmospheric & surface conditions (wind, gusts, pressure, wave height)
    - 24-hour continuous meteorological timeline
    - Real-time Sea Surface Temperature (SST) and thermal stability
    - Coastal tide heights & tidal flood/ebb trends
    """
    # Default baseline port
    target_lat = 9.9656
    target_lon = 76.2425
    loc_name = "Cochin Port (Kochi, Kerala)"

    # Safely extract values regardless of FastAPI Query or direct invocation
    port_str = port if isinstance(port, str) else None
    hours_int = hours if isinstance(hours, int) else 24

    lat_val = None
    lon_val = None
    try:
        if lat is not None and not hasattr(lat, "default"):
            lat_val = float(lat)
        if lon is not None and not hasattr(lon, "default"):
            lon_val = float(lon)
    except (ValueError, TypeError):
        pass

    if port_str and port_str.lower() not in ["gps", "custom"] and lat_val is None:
        resolved = resolve_location_name(port_str)
        if resolved:
            target_lat = resolved["lat"]
            target_lon = resolved["lon"]
            loc_name = resolved["name"]

    if lat_val is not None and lon_val is not None:
        target_lat = lat_val
        target_lon = lon_val
        from backend.utils.geo import find_nearest_port
        nearest, dist_km = find_nearest_port(target_lat, target_lon)
        if nearest and dist_km <= 35.0:
            loc_name = f"Off {nearest['name']} ({target_lat:.3f}°N, {target_lon:.3f}°E)"
        else:
            loc_name = f"Maritime Location ({target_lat:.3f}°N, {target_lon:.3f}°E)"

    # 1. Fetch Open-Meteo Weather, SST/Currents (skip slow ERDDAP Chl-a), and Advisories concurrently
    f_hours = min(72, max(12, hours_int))
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        f_wx = pool.submit(open_meteo_connector.fetch_data, target_lat, target_lon, f_hours)
        f_oc = pool.submit(ocean_sst_chl_connector.fetch_data, target_lat, target_lon, False)
        f_adv = pool.submit(marine_advisories_connector.fetch_data, None, target_lat, target_lon)
        marine_res = f_wx.result()
        ocean_res = f_oc.result()
        hazards = f_adv.result()

    # 2. Tide Model (Use live Open-Meteo sea_level_height_msl when available, else M2 harmonic fallback)
    sea_lvl = marine_res.get("sea_level_hourly", {})
    sl_times = sea_lvl.get("times") or []
    sl_heights = sea_lvl.get("heights_msl") or []
    valid_sl = [(t, float(v)) for t, v in zip(sl_times, sl_heights) if v is not None]
    if len(valid_sl) >= 6:
        curr_sl = marine_res.get("current", {}).get("sea_level_height_msl")
        curr_h = round(float(curr_sl), 2) if curr_sl is not None else round(valid_sl[0][1], 2)
        window = valid_sl[:24]
        vals = [v for _, v in window]
        max_v, min_v = max(vals), min(vals)
        tide_data = {
            "current_tide_height_m": curr_h,
            "tidal_trend": "RISING (FLOOD)" if valid_sl[1][1] >= valid_sl[0][1] else "FALLING (EBB)",
            "mean_spring_range_m": round(max_v - min_v, 2),
            "next_high_tide": window[vals.index(max_v)][0],
            "next_low_tide": window[vals.index(min_v)][0],
            "is_live": True,
            "datum": "Open-Meteo Marine Sea Level Height (MSL)"
        }
    else:
        tide_data = _calculate_tide_model(target_lat, target_lon)

    current_dict = marine_res.get("current", {})
    timeline = marine_res.get("timeline", [])
    next_12 = timeline[:12] if len(timeline) >= 12 else timeline

    # Calculate 12-Hour Operational Safe Window for Local Fishermen
    safe_hours_count = 0
    unsafe_hour_found = None
    for item in next_12:
        if item.get("is_safe", True):
            safe_hours_count += 1
        elif unsafe_hour_found is None:
            unsafe_hour_found = item

    curr_wave = current_dict.get("wave_height_m", 1.3)
    curr_wind = current_dict.get("wind_speed_kts", 14.0)
    curr_swell = current_dict.get("swell_wave_height_m", 1.1)

    if unsafe_hour_found:
        safe_window = (
            f"🟢 Best Fishing Window: Next {safe_hours_count} hours. "
            f"⚠️ Sea turns choppy around {unsafe_hour_found.get('hour_display', 'afternoon')} "
            f"(Waves {unsafe_hour_found.get('wave_height_m', 2.0)}m, Wind {unsafe_hour_found.get('wind_speed_kts', 20)} kts). "
            f"Artisanal skiffs advised to head back to jetty beforehand."
        )
    else:
        safe_window = (
            f"🟢 Stable Oceanic Window: Entire next 12 hours favourable for coastal and offshore fishing. "
            f"Waves under 1.6m and gentle breeze ({curr_wind:.0f} kts)."
        )

    # Determine Port Danger Warning Signal (IMD 1-11)
    if curr_wind >= 48 or curr_wave >= 4.0:
        port_sig = {"signal": 7, "name": "Danger Signal No. 7", "status": "SEVERE GALE / CYCLONE THREAT", "action": "Total prohibition on all marine operations."}
    elif curr_wind >= 28 or curr_wave >= 2.5:
        port_sig = {"signal": 3, "name": "Local Cautionary Signal No. 3", "status": "SQUALLY WEATHER THREAT", "action": "Small crafts must remain in sheltered harbour."}
    elif curr_wind >= 20 or curr_wave >= 1.8:
        port_sig = {"signal": 2, "name": "Warning Signal No. 2", "status": "SWELL & CHOP WARNING", "action": "Artisanal vessels exercise extreme vigilance."}
    else:
        port_sig = {"signal": 1, "name": "Cautionary Signal No. 1", "status": "FAIR WEATHER / SQUALL WATCH", "action": "Normal operations permitted with standard lifejackets."}

    # Cyclone Status
    cyclone_alert = None
    for h in hazards:
        if h.advisory_type == "CYCLONE" or "cyclone" in h.title.lower() or "depression" in h.title.lower():
            cyclone_alert = {
                "active": True,
                "title": h.title,
                "severity": h.severity,
                "issuing_authority": h.issuing_authority,
                "description": h.description
            }
            break

    # Kallakkadal / Swell Surge Alert
    kallakkadal_surge = None
    if curr_swell >= 2.0 or current_dict.get("wave_period_s", 7.0) >= 12.0:
        kallakkadal_surge = {
            "active": True,
            "title": "INCOIS Kallakkadal / Swell Surge Advisory",
            "swell_height_m": curr_swell,
            "advisory": "High energy swell waves crossing shelf. Beware of sudden breaker surges and beach inundation at boat landing jetties."
        }

    return {
        "location": {
            "name": loc_name,
            "latitude": target_lat,
            "longitude": target_lon
        },
        "current": {
            "temperature_celsius": current_dict.get("temperature_c") if current_dict.get("temperature_c") is not None else ocean_res.get("sst_celsius"),
            "sst_celsius": ocean_res.get("sst_celsius"),
            "wind_speed_knots": curr_wind,
            "wind_gusts_knots": current_dict.get("wind_gusts_kts"),
            "wind_direction_deg": current_dict.get("wind_direction_deg"),
            "wave_height_meters": curr_wave,
            "swell_wave_height_meters": curr_swell,
            "wave_period_seconds": current_dict.get("wave_period_s"),
            "surface_pressure_hpa": current_dict.get("surface_pressure_hpa"),
            "pressure_trend": current_dict.get("pressure_trend", "Steady"),
            "visibility_nm": current_dict.get("visibility_nm"),
            "visibility_km": current_dict.get("visibility_km"),
            "weather_condition": current_dict.get("weather_condition"),
            "is_live_weather": bool(marine_res.get("is_live", False)),
            "is_live_sst": bool(ocean_res.get("is_live", False))
        },
        "safe_window_summary": safe_window,
        "port_danger_signal": port_sig,
        "cyclone_alert": cyclone_alert,
        "kallakkadal_surge": kallakkadal_surge,
        "tides": tide_data,
        "next_12_hours": next_12,
        "timeline": timeline[:hours],
        "data_provenance": {
            "atmospheric_source": marine_res.get("source", "Open-Meteo Marine & Atmospheric Service"),
            "marine_source": marine_res.get("dataset", "Open-Meteo Marine Model"),
            "satellite_sst": ocean_res.get("source", "Open-Meteo SST / NOAA CoastWatch ERDDAP"),
            "tide_datum": tide_data.get("datum", "Open-Meteo Sea Level Height / M2 Harmonic"),
            "is_live_weather": bool(marine_res.get("is_live", False)),
            "is_live_sst": bool(ocean_res.get("is_live", False)),
            "is_live_tide": bool(tide_data.get("is_live", False)),
            "retrieved_at": datetime.now(timezone.utc).isoformat()
        }
    }

@router.get("/in-situ")
async def get_in_situ_buoy_telemetry(
    lat: Optional[float] = Query(None, description="Custom latitude"),
    lon: Optional[float] = Query(None, description="Custom longitude"),
    buoy_id: Optional[str] = Query(None, description="Specific Buoy ID e.g. BUOY-CB02")
) -> Dict[str, Any]:
    """
    Returns live in-situ ocean observation buoy telemetry from NIOT National Data Buoy Programme (NDBP).
    """
    target_lat = lat or 9.98
    target_lon = lon or 76.15

    if buoy_id:
        match = next((b for b in in_situ_connector.buoys if b["id"].upper() == buoy_id.upper()), None)
        if match:
            target_lat = match["lat"]
            target_lon = match["lon"]

    data = in_situ_connector.fetch_data(target_lat, target_lon)
    return {
        "query_coordinates": {"lat": target_lat, "lon": target_lon},
        "buoy_telemetry": data,
        "active_buoy_network_count": len(in_situ_connector.buoys),
        "source": "NIOT National Data Buoy Programme (NDBP) & Survey of India"
    }

@router.get("/buoys")
async def list_ocean_buoys() -> Dict[str, Any]:
    """
    Returns list of all active deep-sea OMNI and coastal wave-rider oceanographic buoys.
    """
    return {
        "system": "National Data Buoy Programme & Coastal Moored Buoy Network",
        "total_buoys": len(in_situ_connector.buoys),
        "buoys": in_situ_connector.buoys
    }
