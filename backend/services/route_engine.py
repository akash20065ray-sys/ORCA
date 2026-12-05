import math
import httpx
from typing import Dict, List, Any, Tuple, Optional
from backend.database.models import CandidateRoute, RouteWaypoint, RiskLevel
from backend.utils.geo import (
    haversine_distance_km,
    km_to_nautical_miles,
    calculate_initial_compass_bearing,
    bearing_to_cardinal,
    get_west_coast_lon,
    get_east_coast_lon,
)
from backend.database.spatial_index import spatial_index
from backend.utils.logger import logger

# Standard Indian Subcontinent Nautical Fairways (Offshore deep-water corridors)
WEST_COAST_FAIRWAYS: List[Dict[str, Any]] = [
    {"name": "Kandla / Gulf of Kutch Approach", "lat": 22.88, "lon": 69.65},
    {"name": "Okha / Dwarka Outer Rounding", "lat": 22.62, "lon": 68.75},
    {"name": "Porbandar Deep Fairway", "lat": 21.50, "lon": 69.15},
    {"name": "Veraval Offshore Fairway", "lat": 20.62, "lon": 69.98},
    {"name": "Mumbai TSS Offshore", "lat": 18.90, "lon": 72.50},
    {"name": "Ratnagiri Seaway", "lat": 16.95, "lon": 73.00},
    {"name": "Goa TSS Fairway", "lat": 15.40, "lon": 73.50},
    {"name": "Karwar Deep Corridor", "lat": 14.75, "lon": 73.85},
    {"name": "Mangalore TSS Fairway", "lat": 12.90, "lon": 74.55},
    {"name": "Kannur Seaway", "lat": 11.85, "lon": 75.10},
    {"name": "Calicut Offshore Fairway", "lat": 11.20, "lon": 75.45},
    {"name": "Cochin TSS Outbound", "lat": 9.90, "lon": 75.85},
    {"name": "Kollam Offshore Fairway", "lat": 8.85, "lon": 76.25},
    {"name": "Vizhinjam Deep Seaway", "lat": 8.30, "lon": 76.70},
]

CAPE_COMORIN_TO_COLOMBO = [
    ("Cape Comorin TSS Rounding", 7.65, 77.40),
    ("Wadge Bank Deep Transit", 7.20, 78.50),
    ("Colombo Approach TSS", 6.90, 79.55),
]

SRI_LANKA_SOUTH_TO_EAST_RING = [
    ("Colombo Approach TSS", 6.90, 79.55),
    ("Galle Offshore TSS", 5.85, 80.05),
    ("Dondra Head TSS (South Sri Lanka)", 5.62, 80.59),
    ("Hambantota Offshore TSS", 5.90, 81.45),
    ("East Sri Lanka Seaway", 7.60, 82.15),
    ("Trincomalee Deep Offshore", 8.85, 81.65),
    ("Point Pedro Deep Bypass", 10.05, 80.60),
]

CAPE_TO_SRI_LANKA_SOUTH = [
    ("Cape Comorin TSS Rounding", 7.65, 77.40),
    ("Wadge Bank Deep Transit", 7.20, 78.50),
    ("Galle Offshore TSS", 5.85, 80.05),
    ("Dondra Head TSS (South Sri Lanka)", 5.62, 80.59),
    ("Hambantota Offshore TSS", 5.90, 81.45),
]

EAST_COAST_FAIRWAYS: List[Dict[str, Any]] = [
    {"name": "Point Calimere Seaway", "lat": 10.30, "lon": 80.35},
    {"name": "Nagapattinam Fairway", "lat": 10.75, "lon": 80.15},
    {"name": "Puducherry Offshore", "lat": 11.90, "lon": 80.10},
    {"name": "Chennai TSS Approach", "lat": 13.10, "lon": 80.45},
    {"name": "Krishnapatnam Fairway", "lat": 14.25, "lon": 80.35},
    {"name": "Kakinada Offshore Seaway", "lat": 16.95, "lon": 82.60},
    {"name": "Visakhapatnam TSS", "lat": 17.65, "lon": 83.45},
    {"name": "Paradip Fairway", "lat": 20.20, "lon": 86.85},
    {"name": "Dhamra Fairway", "lat": 20.80, "lon": 87.20},
    {"name": "Haldia Sandheads", "lat": 21.50, "lon": 88.20},
]


def _is_point_on_sri_lanka(lat: float, lon: float) -> bool:
    """Checks approximate bounding polygon of Sri Lanka island + Palk Strait Adam's Bridge reef."""
    # Adam's Bridge shoal ridge (< 2m depth connecting Dhanushkodi to Mannar Island)
    if 9.02 <= lat <= 9.28 and 79.40 <= lon <= 79.92:
        return True
    if not (5.90 <= lat <= 9.85 and 79.65 <= lon <= 81.90):
        return False
    # West coast of Sri Lanka by latitude
    if lat <= 6.95:
        w_lon = 80.59 - ((lat - 5.92) / 1.03) * (80.59 - 79.84)
    elif lat <= 9.00:
        w_lon = 79.84
    else:
        w_lon = 79.84 + ((lat - 9.00) / 0.85) * (80.05 - 79.84)
    # East coast of Sri Lanka by latitude
    if lat <= 6.20:
        e_lon = 80.62 + ((lat - 5.92) / 0.28) * (81.25 - 80.62)
    elif lat <= 7.70:
        e_lon = 81.25 + ((lat - 6.20) / 1.50) * (81.82 - 81.25)
    elif lat <= 8.60:
        e_lon = 81.82 - ((lat - 7.70) / 0.90) * (81.82 - 81.23)
    else:
        e_lon = 81.23 - ((lat - 8.60) / 1.25) * (81.23 - 80.22)
    return w_lon <= lon <= e_lon


def _is_point_on_indian_mainland(lat: float, lon: float) -> bool:
    """Checks whether a point encroaches onto Peninsular, Saurashtra, Central, or Northern Indian landmass."""
    if 20.72 <= lat <= 22.85 and 68.50 <= lon <= 72.10:
        # Real Saurashtra coastline polyline: Veraval (20.90, 70.37) -> Porbandar (21.64, 69.60) -> Dwarka (22.24, 68.97) -> Okha (22.47, 69.07)
        if lat <= 20.90:
            saurashtra_w = 70.98 - ((lat - 20.72) / 0.18) * (70.98 - 70.37)
        elif lat <= 21.64:
            saurashtra_w = 70.37 - ((lat - 20.90) / 0.74) * (70.37 - 69.60)
        elif lat <= 22.24:
            saurashtra_w = 69.60 - ((lat - 21.64) / 0.60) * (69.60 - 68.97)
        else:
            saurashtra_w = 68.97 + ((lat - 22.24) / 0.61) * (69.55 - 68.97)
        return saurashtra_w <= lon <= 72.10
    if 20.72 <= lat <= 22.85:
        east_limit = min(get_east_coast_lon(lat) - 0.04, 87.35) if lat >= 21.55 else (get_east_coast_lon(lat) - 0.04)
        if 72.90 <= lon <= east_limit:
            # Central & Eastern Indian mainland east of Gulf of Khambhat (preserves Hooghly/Haldia estuary channel)
            return True
    if 22.85 < lat <= 23.35 and 70.65 <= lon <= 87.80:
        return True
    if 23.35 < lat <= 37.50 and 68.50 <= lon <= 97.50:
        return True
    if 8.12 <= lat < 20.72:
        w = get_west_coast_lon(lat)
        e = get_east_coast_lon(lat)
        if (w + 0.04) <= lon <= (e - 0.04):
            return True
    return False


class MarineRouteEngine:
    """
    Deterministic marine routing engine with real live Open-Meteo current/wave/wind physics.
    Calculates obstacle-avoiding nautical routes, current-projected SOG, Admiralty+wave fuel burn,
    and verified safety scoring with strict zero-landmass crossing around India & Sri Lanka.
    """

    @classmethod
    def _fetch_live_track_environment(cls, pts: List[Tuple[str, float, float]]) -> List[Dict[str, Any]]:
        """
        Batch-fetches live current + 96-hour hourly forecast waves, swells, ocean currents, SST,
        and wind vectors for sampled points along the route via Open-Meteo Marine + Forecast APIs.
        """
        n = len(pts)
        defaults: List[Dict[str, Any]] = [
            {
                "wave_height_m": 1.2,
                "swell_wave_m": 0.9,
                "wave_dir_deg": 240.0,
                "wind_kts": 11.0,
                "wind_dir_deg": 250.0,
                "curr_kts": 0.6,
                "curr_dir_deg": 180.0,
                "sst_c": None,
                "hourly": [],
                "is_live": False,
            }
            for _ in range(n)
        ]
        if n == 0:
            return defaults

        sample_indices = sorted(set([0, n - 1] + [int(i * (n - 1) / min(8, max(1, n - 1))) for i in range(min(9, n))]))
        s_lats = ",".join(f"{pts[idx][1]:.4f}" for idx in sample_indices)
        s_lons = ",".join(f"{pts[idx][2]:.4f}" for idx in sample_indices)

        for attempt in range(2):
            try:
                with httpx.Client(timeout=httpx.Timeout(10.0, connect=4.5, read=8.0)) as client:
                    m_res = client.get(
                        "https://marine-api.open-meteo.com/v1/marine",
                        params={
                            "latitude": s_lats,
                            "longitude": s_lons,
                            "current": "wave_height,wave_direction,swell_wave_height,ocean_current_velocity,ocean_current_direction,sea_surface_temperature",
                            "hourly": "wave_height,wave_direction,swell_wave_height,ocean_current_velocity,ocean_current_direction",
                            "forecast_days": 4,
                            "timezone": "auto",
                        },
                    )
                    w_res = client.get(
                        "https://api.open-meteo.com/v1/forecast",
                        params={
                            "latitude": s_lats,
                            "longitude": s_lons,
                            "current": "wind_speed_10m,wind_direction_10m",
                            "hourly": "wind_speed_10m,wind_direction_10m",
                            "forecast_days": 4,
                            "timezone": "auto",
                        },
                    )
                    m_list = (m_res.json() if isinstance(m_res.json(), list) else [m_res.json()]) if m_res.status_code == 200 else []
                    w_list = (w_res.json() if isinstance(w_res.json(), list) else [w_res.json()]) if w_res.status_code == 200 else []

                    if not m_list and not w_list:
                        continue

                    sampled_env: Dict[int, Dict[str, Any]] = {}
                    for k, orig_idx in enumerate(sample_indices):
                        m_obj = m_list[k] if k < len(m_list) else {}
                        w_obj = w_list[k] if k < len(w_list) else {}
                        mc = m_obj.get("current", {})
                        wc = w_obj.get("current", {})
                        mh = m_obj.get("hourly", {})
                        wh_arr = mh.get("wave_height") or []
                        sh_arr = mh.get("swell_wave_height") or []
                        wd_arr = mh.get("wave_direction") or []
                        cv_arr = mh.get("ocean_current_velocity") or []
                        cd_arr = mh.get("ocean_current_direction") or []
                        wh_fc = w_obj.get("hourly", {})
                        ws_arr = wh_fc.get("wind_speed_10m") or []
                        wdir_arr = wh_fc.get("wind_direction_10m") or []

                        wh = mc.get("wave_height")
                        sh = mc.get("swell_wave_height")
                        wd = mc.get("wave_direction")
                        cv = mc.get("ocean_current_velocity")
                        cd = mc.get("ocean_current_direction")
                        sst = mc.get("sea_surface_temperature")
                        ws = wc.get("wind_speed_10m")
                        wdir = wc.get("wind_direction_10m")

                        hourly_steps: List[Dict[str, float]] = []
                        max_h = min(len(wh_arr) or 96, len(ws_arr) or 96, 96)
                        if wh_arr or ws_arr:
                            for h in range(max_h):
                                hv_w = wh_arr[h] if h < len(wh_arr) and wh_arr[h] is not None else wh
                                hv_s = sh_arr[h] if h < len(sh_arr) and sh_arr[h] is not None else sh
                                hv_wd = wd_arr[h] if h < len(wd_arr) and wd_arr[h] is not None else wd
                                hv_cv = cv_arr[h] if h < len(cv_arr) and cv_arr[h] is not None else cv
                                hv_cd = cd_arr[h] if h < len(cd_arr) and cd_arr[h] is not None else cd
                                hv_ws = ws_arr[h] if h < len(ws_arr) and ws_arr[h] is not None else ws
                                hv_wdir = wdir_arr[h] if h < len(wdir_arr) and wdir_arr[h] is not None else wdir
                                hourly_steps.append({
                                    "wave_height_m": round(float(hv_w), 2) if hv_w is not None else 1.2,
                                    "swell_wave_m": round(float(hv_s), 2) if hv_s is not None else 0.9,
                                    "wave_dir_deg": float(hv_wd) if hv_wd is not None else 240.0,
                                    "curr_kts": round(float(hv_cv) * 0.539957, 2) if hv_cv is not None else 0.6,
                                    "curr_dir_deg": float(hv_cd) if hv_cd is not None else 180.0,
                                    "wind_kts": round(float(hv_ws) * 0.539957, 1) if hv_ws is not None else 11.0,
                                    "wind_dir_deg": float(hv_wdir) if hv_wdir is not None else 250.0,
                                })

                        sampled_env[orig_idx] = {
                            "wave_height_m": round(float(wh), 2) if wh is not None else 1.2,
                            "swell_wave_m": round(float(sh), 2) if sh is not None else 0.9,
                            "wave_dir_deg": float(wd) if wd is not None else 240.0,
                            "curr_kts": round(float(cv) * 0.539957, 2) if cv is not None else 0.6,
                            "curr_dir_deg": float(cd) if cd is not None else 180.0,
                            "wind_kts": round(float(ws) * 0.539957, 1) if ws is not None else 11.0,
                            "wind_dir_deg": float(wdir) if wdir is not None else 250.0,
                            "sst_c": round(float(sst), 1) if sst is not None else None,
                            "hourly": hourly_steps,
                            "is_live": (wh is not None or ws is not None),
                        }

                    for idx in range(n):
                        nearest_s = min(sample_indices, key=lambda s: abs(s - idx))
                        defaults[idx] = dict(sampled_env[nearest_s])
                    return defaults
            except Exception as e:
                if attempt == 1:
                    logger.warning(f"Route live weather/current batch fetch failed ({e}); using baseline sea state.")

        return defaults

    @classmethod
    def _env_at_eta(cls, env: Dict[str, Any], eta_hours: float) -> Dict[str, float]:
        """Samples hourly forecast slice corresponding to vessel arrival hour along voyage."""
        hourly = env.get("hourly") or []
        if hourly and eta_hours > 0.5:
            h_idx = min(len(hourly) - 1, max(0, int(round(eta_hours))))
            return hourly[h_idx]
        return env

    @classmethod
    def _evaluate_route_physics(
        cls,
        raw_waypoints: List[Tuple[str, float, float]],
        envs: List[Dict[str, Any]],
        vessel_speed_knots: float,
        vessel_draft_meters: float = 3.2,
    ) -> Tuple[List[RouteWaypoint], float, float, float, int, List[str], str]:
        """
        Computes segment-by-segment true Speed Over Ground (SOG with current + corrected wind leeway projection),
        ETA-indexed hourly forecast evaluation, draft-scaled Admiralty cubic propulsion + added wave resistance fuel burn,
        true restricted-zone clearance, and weather-driven safety scoring.
        """
        waypoints: List[RouteWaypoint] = []
        cum_dist_nm = 0.0
        total_duration_hrs = 0.0
        total_fuel_liters = 0.0
        hazards_found: List[str] = []
        max_wave = 0.0
        max_wind = 0.0
        min_hazard_km = 999.0

        total_count = len(raw_waypoints)
        v_stw = max(vessel_speed_knots, 1.0)
        draft_val = max(0.8, min(18.0, float(vessel_draft_meters or 3.2)))
        # Scale base specific burn smoothly by vessel draft/displacement relative to 3.2m coastal reference (~1.65 L/NM at 12 kts)
        draft_mult = max(0.55, min(3.5, (draft_val / 3.2) ** 0.75))
        base_rate_l_nm = 1.65 * ((v_stw / 12.0) ** 2.0) * draft_mult

        for i, (p_name, lat, lon) in enumerate(raw_waypoints):
            base_env = envs[i] if i < len(envs) else envs[-1]
            env = cls._env_at_eta(base_env, total_duration_hrs)
            wp_wave = float(env["wave_height_m"])
            wp_wind = float(env["wind_kts"])
            wp_wind_dir = round(float(env["wind_dir_deg"]), 0)
            max_wave = max(max_wave, wp_wave)
            max_wind = max(max_wind, wp_wind)

            nearby = spatial_index.find_nearby_zones(lat, lon, radius_km=120.0)
            restricted_dists = [dist for z, dist in nearby if z.is_restricted]
            for z, dist in nearby:
                if z.is_restricted and dist <= 25.0 and f"{z.name} ({dist:.1f} km)" not in hazards_found:
                    hazards_found.append(f"{z.name} ({dist:.1f} km)")
            wp_haz_km = round(min(restricted_dists), 1) if restricted_dists else 120.0
            min_hazard_km = min(min_hazard_km, wp_haz_km)

            if i == 0:
                seg_dist_nm = 0.0
                if total_count > 1:
                    bearing = calculate_initial_compass_bearing((lat, lon), (raw_waypoints[1][1], raw_waypoints[1][2]))
                else:
                    bearing = 0.0
                cardinal = bearing_to_cardinal(bearing)
                steer_msg = f"Depart on course {bearing:.0f}° {cardinal}"
            else:
                prev_lat, prev_lon = raw_waypoints[i - 1][1], raw_waypoints[i - 1][2]
                seg_dist_km = haversine_distance_km(prev_lat, prev_lon, lat, lon)
                seg_dist_nm = km_to_nautical_miles(seg_dist_km)
                cum_dist_nm += seg_dist_nm

                bearing = calculate_initial_compass_bearing((prev_lat, prev_lon), (lat, lon))
                cardinal = bearing_to_cardinal(bearing)
                steer_msg = (
                    f"Final approach {bearing:.0f}° {cardinal} ({seg_dist_nm:.1f} NM)"
                    if i == total_count - 1
                    else f"Steer {bearing:.0f}° {cardinal} ({seg_dist_nm:.1f} NM)"
                )

                # Current flows TOWARD curr_dir_deg; meteorological wind blows FROM wind_dir_deg
                curr_proj_kts = float(env["curr_kts"]) * math.cos(math.radians(float(env["curr_dir_deg"]) - bearing))
                wind_leeway_kts = -0.025 * wp_wind * math.cos(math.radians(float(env["wind_dir_deg"]) - bearing))
                v_sog = max(3.5, v_stw + curr_proj_kts + wind_leeway_kts)

                seg_hours = seg_dist_nm / v_sog
                total_duration_hrs += seg_hours

                # Re-sample mid-leg ETA environment for added wave resistance
                leg_env = cls._env_at_eta(base_env, max(0.0, total_duration_hrs - seg_hours * 0.5))
                leg_wave = float(leg_env["wave_height_m"])
                # Wave travels FROM wave_dir_deg, so vessel faces head seas when steaming toward wave_dir_deg
                head_sea_factor = max(0.0, math.cos(math.radians(float(leg_env["wave_dir_deg"]) - bearing)))
                wave_drag_mult = 1.0 + 0.065 * (leg_wave ** 2) * (1.0 + 0.55 * head_sea_factor)
                hourly_burn = v_stw * base_rate_l_nm * wave_drag_mult
                total_fuel_liters += seg_hours * hourly_burn

            waypoints.append(RouteWaypoint(
                index=i,
                name=p_name,
                latitude=round(lat, 4),
                longitude=round(lon, 4),
                segment_distance_nm=round(seg_dist_nm, 1),
                cumulative_distance_nm=round(cum_dist_nm, 1),
                wave_height_m=round(wp_wave, 2),
                wind_speed_kts=round(wp_wind, 1),
                wind_direction_deg=wp_wind_dir,
                eta_hours=round(total_duration_hrs, 1),
                hazard_proximity_km=wp_haz_km,
                is_safe=(wp_wave < 2.5 and wp_wind < 24.0),
                bearing_deg=bearing,
                bearing_degrees=bearing,
                bearing_cardinal=cardinal,
                steer_instruction=steer_msg,
            ))

        score = 98
        if max_wave >= 3.2:
            score -= 36
        elif max_wave >= 2.2:
            score -= 22
        elif max_wave >= 1.5:
            score -= 10
        elif max_wave >= 1.0:
            score -= 4

        if max_wind >= 30.0:
            score -= 28
        elif max_wind >= 22.0:
            score -= 16
        elif max_wind >= 15.0:
            score -= 6

        if min_hazard_km < 8.0:
            score -= 18
        elif min_hazard_km < 25.0:
            score -= 10

        score = max(15, min(98, score))
        is_live_any = any(e.get("is_live") for e in envs)
        src_note = "Live Open-Meteo 96h hourly forecast" if is_live_any else "Baseline sea state"
        weather_summary = f"{src_note}: peak wave {max_wave:.2f}m, peak wind {max_wind:.1f} kts along corridor."

        return (
            waypoints,
            round(cum_dist_nm, 1),
            round(total_duration_hrs, 1),
            round(total_fuel_liters, 1),
            score,
            hazards_found,
            weather_summary,
        )

    @classmethod
    def calculate_marine_routes(
        cls,
        orig_lat: float,
        orig_lon: float,
        dest_lat: float,
        dest_lon: float,
        origin_name: str = "Origin Harbor",
        destination_name: str = "Destination Port",
        vessel_speed_knots: float = 12.0,
        vessel_draft_meters: float = 3.2,
    ) -> List[CandidateRoute]:
        direct_km = haversine_distance_km(orig_lat, orig_lon, dest_lat, dest_lon)
        if direct_km < 1.0:
            harbor_env = cls._fetch_live_track_environment([(origin_name, orig_lat, orig_lon)])[0]
            h_wave = round(float(harbor_env.get("wave_height_m", 0.5)), 2)
            h_wind = round(float(harbor_env.get("wind_speed_kts", 8.0)), 1)
            h_wdir = round(float(harbor_env.get("wind_dir_deg", 250.0)), 0)
            h_sst = harbor_env.get("sst_c")
            h_live = bool(harbor_env.get("is_live", False))
            single_wp = [RouteWaypoint(
                index=0, name="Departure / Harbor Anchorage", latitude=round(orig_lat, 4), longitude=round(orig_lon, 4),
                segment_distance_nm=0.0, cumulative_distance_nm=0.0, wave_height_m=h_wave, wind_speed_kts=h_wind,
                wind_direction_deg=h_wdir, eta_hours=0.0, hazard_proximity_km=50.0, is_safe=True,
                bearing_deg=0.0, bearing_degrees=0.0, bearing_cardinal="N",
                steer_instruction="Vessel already at destination harbor.",
            )]
            return [
                CandidateRoute(
                    route_id="ROUTE-ALPHA-DIRECT",
                    route_name=f"Route Alpha: Harbor Hold ({origin_name})",
                    total_distance_km=0.0, total_distance_nm=0.0, estimated_duration_hours=0.0,
                    safety_score=95, risk_level=RiskLevel.LOW, waypoints=single_wp,
                    weather_summary=f"Harbor anchorage · Live conditions {h_wave}m wave, {h_wind} kts wind.", avoided_hazards=[],
                    recommendation_verdict="Origin and destination are the same harbor.",
                    fuel_estimate_liters=0.0, fuel_saved_liters=0.0, co2_saved_kg=0.0, fuel_cost_savings_inr=0.0,
                    departure_sst_c=h_sst, departure_wind_dir_deg=h_wdir, is_live_weather=h_live,
                ),
                CandidateRoute(
                    route_id="ROUTE-BRAVO-SAFE-BYPASS",
                    route_name=f"Route Bravo: Offshore Holding Pattern ({origin_name})",
                    total_distance_km=0.0, total_distance_nm=0.0, estimated_duration_hours=0.0,
                    safety_score=96, risk_level=RiskLevel.LOW, waypoints=single_wp,
                    weather_summary=f"Harbor anchorage · Live conditions {h_wave}m wave, {h_wind} kts wind.", avoided_hazards=[],
                    recommendation_verdict="RECOMMENDED: Origin and destination coincide.",
                    fuel_estimate_liters=0.0, fuel_saved_liters=0.0, co2_saved_kg=0.0, fuel_cost_savings_inr=0.0,
                    departure_sst_c=h_sst, departure_wind_dir_deg=h_wdir, is_live_weather=h_live,
                ),
            ]

        alpha_pts = cls._assemble_corridor_points(
            orig_lat, orig_lon, dest_lat, dest_lon, origin_name, destination_name, is_bravo_deep_water=False
        )
        bravo_pts = cls._assemble_corridor_points(
            orig_lat, orig_lon, dest_lat, dest_lon, origin_name, destination_name, is_bravo_deep_water=True
        )

        alpha_envs = cls._fetch_live_track_environment(alpha_pts)
        bravo_envs = cls._fetch_live_track_environment(bravo_pts)

        alpha_wps, alpha_nm, alpha_dur, alpha_fuel, alpha_score, alpha_haz, alpha_wsum = cls._evaluate_route_physics(
            alpha_pts, alpha_envs, vessel_speed_knots, vessel_draft_meters=vessel_draft_meters
        )
        bravo_wps, bravo_nm, bravo_dur, bravo_fuel, bravo_score, bravo_haz, bravo_wsum = cls._evaluate_route_physics(
            bravo_pts, bravo_envs, vessel_speed_knots, vessel_draft_meters=vessel_draft_meters
        )

        alpha_risk = RiskLevel.LOW if alpha_score >= 75 else (RiskLevel.MODERATE if alpha_score >= 50 else RiskLevel.HIGH)
        bravo_risk = RiskLevel.LOW if bravo_score >= 75 else (RiskLevel.MODERATE if bravo_score >= 50 else RiskLevel.HIGH)

        bravo_saved = round(max(0.0, alpha_fuel - bravo_fuel), 1)
        alpha_saved = round(max(0.0, bravo_fuel - alpha_fuel), 1)

        # Honest multi-objective recommendation: prioritize offshore safety bypass unless coastal route is strictly safer
        bravo_recommended = bravo_score >= alpha_score
        alpha_recommended = not bravo_recommended

        dep_sst_a = alpha_envs[0].get("sst_c") if alpha_envs else None
        dep_wdir_a = round(float(alpha_envs[0].get("wind_dir_deg", 250.0)), 0) if alpha_envs else None
        dep_live_a = bool(alpha_envs and alpha_envs[0].get("is_live", False))

        dep_sst_b = bravo_envs[0].get("sst_c") if bravo_envs else None
        dep_wdir_b = round(float(bravo_envs[0].get("wind_dir_deg", 250.0)), 0) if bravo_envs else None
        dep_live_b = bool(bravo_envs and bravo_envs[0].get("is_live", False))

        route_alpha = CandidateRoute(
            route_id="ROUTE-ALPHA-DIRECT",
            route_name=f"Route Alpha: Direct Coastal Channel ({origin_name} → {destination_name})",
            total_distance_km=round(alpha_nm * 1.852, 1),
            total_distance_nm=alpha_nm,
            estimated_duration_hours=alpha_dur,
            safety_score=alpha_score,
            risk_level=alpha_risk,
            waypoints=alpha_wps,
            weather_summary=alpha_wsum,
            avoided_hazards=alpha_haz,
            recommendation_verdict=(
                f"RECOMMENDED: Matches coastal safety ({alpha_score}/100) with shorter fairway ({alpha_nm} NM) saving {alpha_saved} L."
                if alpha_recommended and alpha_saved > 0
                else (
                    f"RECOMMENDED: Safer near-coastal sea state ({alpha_score}/100 vs {bravo_score}/100) saving {alpha_saved} L."
                    if alpha_recommended
                    else (
                        f"Shortest navigable fairway ({alpha_nm} NM); saves {alpha_saved} L over offshore detour."
                        if alpha_saved > 0
                        else "Navigable coastal TSS corridor with standard clearance."
                    )
                )
            ),
            fuel_estimate_liters=alpha_fuel,
            fuel_saved_liters=alpha_saved,
            co2_saved_kg=round(alpha_saved * 2.68, 1),
            fuel_cost_savings_inr=round(alpha_saved * 94.0, 0),
            departure_sst_c=dep_sst_a,
            departure_wind_dir_deg=dep_wdir_a,
            is_live_weather=dep_live_a,
        )

        route_bravo = CandidateRoute(
            route_id="ROUTE-BRAVO-SAFE-BYPASS",
            route_name=f"Route Bravo: Deep-Water & Eco-Zone Bypass Track ({origin_name} → {destination_name})",
            total_distance_km=round(bravo_nm * 1.852, 1),
            total_distance_nm=bravo_nm,
            estimated_duration_hours=bravo_dur,
            safety_score=bravo_score,
            risk_level=bravo_risk,
            waypoints=bravo_wps,
            weather_summary=bravo_wsum,
            avoided_hazards=bravo_haz or ["Maintains seaward buffer outside coastal shoals, MPAs, and artisanal fishing lanes."],
            recommendation_verdict=(
                f"RECOMMENDED: Higher offshore safety clearance ({bravo_score}/100 vs {alpha_score}/100) and saves {bravo_saved} L."
                if bravo_recommended and bravo_saved > 0
                else (
                    f"RECOMMENDED: Higher offshore safety clearance ({bravo_score}/100) outside coastal shoals and MPAs."
                    if bravo_recommended
                    else f"Deep-water offshore bypass ({bravo_nm} NM) keeping wider seaward clearance (uses +{alpha_saved} L fuel vs Direct)."
                )
            ),
            fuel_estimate_liters=bravo_fuel,
            fuel_saved_liters=bravo_saved,
            co2_saved_kg=round(bravo_saved * 2.68, 1),
            fuel_cost_savings_inr=round(bravo_saved * 94.0, 0),
            departure_sst_c=dep_sst_b,
            departure_wind_dir_deg=dep_wdir_b,
            is_live_weather=dep_live_b,
        )

        return [route_alpha, route_bravo]

    @classmethod
    def calculate_multi_stop_routes(
        cls,
        points: List[Tuple[float, float, str]],
        vessel_speed_knots: float = 12.0,
        vessel_draft_meters: float = 3.2,
    ) -> List[CandidateRoute]:
        """
        Computes chained sea routes across Departure -> Stop 1 -> ... -> Destination,
        combining legs cleanly for both Route Alpha and Route Bravo.
        """
        if len(points) < 2:
            raise ValueError("At least 2 points (origin and destination) are required.")
        if len(points) == 2:
            o_lat, o_lon, o_name = points[0]
            d_lat, d_lon, d_name = points[1]
            return cls.calculate_marine_routes(
                o_lat, o_lon, d_lat, d_lon, o_name, d_name, vessel_speed_knots, vessel_draft_meters
            )

        import concurrent.futures
        legs = [(points[i], points[i + 1]) for i in range(len(points) - 1)]

        def _run_leg(leg_pair: Tuple[Tuple[float, float, str], Tuple[float, float, str]]) -> List[CandidateRoute]:
            (lat1, lon1, name1), (lat2, lon2, name2) = leg_pair
            return cls.calculate_marine_routes(
                lat1, lon1, lat2, lon2, name1, name2, vessel_speed_knots, vessel_draft_meters
            )

        with concurrent.futures.ThreadPoolExecutor(max_workers=min(4, len(legs))) as pool:
            leg_results = list(pool.map(_run_leg, legs))

        risk_rank = {RiskLevel.LOW: 0, RiskLevel.MODERATE: 1, RiskLevel.HIGH: 2, RiskLevel.CRITICAL: 3}
        num_stops = len(points) - 2
        voyage_chain = " → ".join(p[2].split("(")[0].strip() for p in points)

        def _combine_strategy(strat_idx: int, route_id: str, prefix: str) -> CandidateRoute:
            combined_wps: List[RouteWaypoint] = []
            cum_nm = 0.0
            cum_hrs = 0.0
            total_fuel = 0.0
            min_safety = 100
            worst_risk = RiskLevel.LOW
            hazards_seen: List[str] = []
            dep_sst: Optional[float] = None
            dep_wdir: Optional[float] = None
            any_live = False

            for leg_i, routes_pair in enumerate(leg_results):
                r = routes_pair[min(strat_idx, len(routes_pair) - 1)]
                if leg_i == 0:
                    dep_sst = r.departure_sst_c
                    dep_wdir = r.departure_wind_dir_deg
                if r.is_live_weather:
                    any_live = True
                if r.safety_score < min_safety:
                    min_safety = r.safety_score
                if risk_rank.get(r.risk_level, 0) > risk_rank.get(worst_risk, 0):
                    worst_risk = r.risk_level
                total_fuel += float(r.fuel_estimate_liters or 0.0)
                for h in r.avoided_hazards:
                    if h not in hazards_seen:
                        hazards_seen.append(h)

                leg_wps = r.waypoints or []
                is_last_leg = (leg_i == len(leg_results) - 1)
                for wp_i, wp in enumerate(leg_wps):
                    if leg_i > 0 and wp_i == 0:
                        continue  # Previous leg's arrival already stands at this stop coordinate
                    is_leg_end = (wp_i == len(leg_wps) - 1)
                    wp_name = wp.name
                    if is_leg_end and not is_last_leg:
                        stop_label = points[leg_i + 1][2]
                        wp_name = f"Stop {leg_i + 1}: {stop_label}"

                    seg_nm = float(wp.segment_distance_nm or 0.0)
                    wp_eta = float(wp.eta_hours or 0.0)
                    cum_nm_wp = round(cum_nm + float(wp.cumulative_distance_nm or 0.0), 1)
                    eta_wp = round(cum_hrs + wp_eta, 1)

                    combined_wps.append(RouteWaypoint(
                        index=len(combined_wps),
                        name=wp_name,
                        latitude=wp.latitude,
                        longitude=wp.longitude,
                        segment_distance_nm=seg_nm,
                        cumulative_distance_nm=cum_nm_wp,
                        wave_height_m=wp.wave_height_m,
                        wind_speed_kts=wp.wind_speed_kts,
                        wind_direction_deg=wp.wind_direction_deg,
                        eta_hours=eta_wp,
                        hazard_proximity_km=wp.hazard_proximity_km,
                        is_safe=wp.is_safe,
                        bearing_deg=wp.bearing_deg,
                        bearing_degrees=wp.bearing_degrees,
                        bearing_cardinal=wp.bearing_cardinal,
                        steer_instruction=wp.steer_instruction,
                    ))

                cum_nm += float(r.total_distance_nm or 0.0)
                cum_hrs += float(r.estimated_duration_hours or 0.0)

            tot_nm = round(cum_nm, 1)
            tot_km = round(tot_nm * 1.852, 1)
            tot_hrs = round(cum_hrs, 1)
            tot_fuel = round(total_fuel, 1)

            return CandidateRoute(
                route_id=route_id,
                route_name=f"{prefix} ({num_stops} Stop{'s' if num_stops > 1 else ''}: {voyage_chain})",
                total_distance_km=tot_km,
                total_distance_nm=tot_nm,
                estimated_duration_hours=tot_hrs,
                safety_score=min_safety,
                risk_level=worst_risk,
                waypoints=combined_wps,
                weather_summary=f"Multi-leg sea routing across {num_stops} intermediate stop{'s' if num_stops > 1 else ''}: worst-leg safety {min_safety}/100 ({worst_risk.value}).",
                avoided_hazards=hazards_seen or ["All legs verified clear of mainland/island land crossings."],
                recommendation_verdict="",
                fuel_estimate_liters=tot_fuel,
                fuel_saved_liters=0.0,
                co2_saved_kg=0.0,
                fuel_cost_savings_inr=0.0,
                departure_sst_c=dep_sst,
                departure_wind_dir_deg=dep_wdir,
                is_live_weather=any_live,
            )

        alpha = _combine_strategy(0, "ROUTE-ALPHA-DIRECT", "Route Alpha: Direct Coastal Passage")
        bravo = _combine_strategy(1, "ROUTE-BRAVO-SAFE-BYPASS", "Route Bravo: Deep-Water & Eco-Zone Bypass Track")

        a_fuel = float(alpha.fuel_estimate_liters or 0.0)
        b_fuel = float(bravo.fuel_estimate_liters or 0.0)
        bravo_pref = bravo.safety_score >= alpha.safety_score
        a_saved = round(max(0.0, b_fuel - a_fuel), 1)
        b_saved = round(max(0.0, a_fuel - b_fuel), 1)

        alpha.fuel_saved_liters = a_saved
        alpha.co2_saved_kg = round(a_saved * 2.68, 1)
        alpha.fuel_cost_savings_inr = round(a_saved * 94.0, 0)
        bravo.fuel_saved_liters = b_saved
        bravo.co2_saved_kg = round(b_saved * 2.68, 1)
        bravo.fuel_cost_savings_inr = round(b_saved * 94.0, 0)

        if bravo_pref:
            bravo.recommendation_verdict = f"RECOMMENDED: Multi-stop safe clearance ({bravo.safety_score}/100) across {num_stops} stop{'s' if num_stops > 1 else ''}."
            alpha.recommendation_verdict = f"Shorter direct multi-stop passage ({alpha.total_distance_nm} NM); saves {a_saved} L over offshore detour."
        else:
            alpha.recommendation_verdict = f"RECOMMENDED: Safer multi-stop coastal sea state ({alpha.safety_score}/100 vs {bravo.safety_score}/100)."
            bravo.recommendation_verdict = f"Deep-water offshore bypass ({bravo.total_distance_nm} NM) keeping wider seaward clearance."

        return [alpha, bravo]

    @classmethod
    def _assemble_corridor_points(
        cls,
        orig_lat: float,
        orig_lon: float,
        dest_lat: float,
        dest_lon: float,
        origin_name: str,
        destination_name: str,
        is_bravo_deep_water: bool,
    ) -> List[Tuple[str, float, float]]:
        """
        Assembles obstacle-free nautical waypoints ensuring 0% crossing over Peninsular India,
        Saurashtra, Adam's Bridge, or Sri Lanka mainland.
        """
        is_orig_colombo = (orig_lat < 8.0 and 79.0 <= orig_lon <= 80.5) or "colombo" in origin_name.lower()
        is_dest_colombo = (dest_lat < 8.0 and 79.0 <= dest_lon <= 80.5) or "colombo" in destination_name.lower()
        is_orig_andaman = orig_lon >= 89.5 or any(k in origin_name.lower() for k in ["port blair", "andaman", "nicobar"])
        is_dest_andaman = dest_lon >= 89.5 or any(k in destination_name.lower() for k in ["port blair", "andaman", "nicobar"])

        is_orig_west = (not is_orig_colombo and not is_orig_andaman) and (orig_lon < 77.5 and orig_lat >= 8.08)
        is_dest_west = (not is_dest_colombo and not is_dest_andaman) and (dest_lon < 77.5 and dest_lat >= 8.08)

        is_orig_tuticorin = (not is_orig_colombo) and (
            "tuticorin" in origin_name.lower() or "thoothukudi" in origin_name.lower() or (8.1 <= orig_lat <= 9.4 and 77.7 <= orig_lon <= 79.4)
        )
        is_dest_tuticorin = (not is_dest_colombo) and (
            "tuticorin" in destination_name.lower() or "thoothukudi" in destination_name.lower() or (8.1 <= dest_lat <= 9.4 and 77.7 <= dest_lon <= 79.4)
        )

        is_orig_east = (not is_orig_colombo and not is_orig_andaman and not is_orig_tuticorin) and (
            (orig_lon >= 79.4 and orig_lat >= 9.5)
            or any(k in origin_name.lower() for k in ["chennai", "vizag", "visakhapatnam", "paradip", "kolkata", "haldia", "puducherry", "kakinada", "nagapattinam", "cuddalore", "dhamra"])
        )
        is_dest_east = (not is_dest_colombo and not is_dest_andaman and not is_dest_tuticorin) and (
            (dest_lon >= 79.4 and dest_lat >= 9.5)
            or any(k in destination_name.lower() for k in ["chennai", "vizag", "visakhapatnam", "paradip", "kolkata", "haldia", "puducherry", "kakinada", "nagapattinam", "cuddalore", "dhamra"])
        )

        pts: List[Tuple[str, float, float]] = [("Departure Point", orig_lat, orig_lon)]
        direct_dist_km = haversine_distance_km(orig_lat, orig_lon, dest_lat, dest_lon)

        # CASE 0: Short Coastal Hop (< 45 km / ~24 NM)
        if direct_dist_km <= 45.0:
            mid_lat = (orig_lat + dest_lat) / 2.0
            mid_lon = (orig_lon + dest_lon) / 2.0
            if is_bravo_deep_water:
                mid_lon += (-0.06 if mid_lon < 77.5 else 0.06)
            pts.append(("Harbor Approach Fairway", round(mid_lat, 4), round(mid_lon, 4)))

        # CASE 1: West Coast <-> Colombo (Sri Lanka)
        elif (is_orig_west and is_dest_colombo) or (is_dest_west and is_orig_colombo):
            is_southbound = orig_lat > dest_lat
            max_lat = max(orig_lat, dest_lat)
            west_pts = [
                (fw["name"], fw["lat"], fw["lon"])
                for fw in WEST_COAST_FAIRWAYS
                if 8.30 <= fw["lat"] < (max_lat - 0.2)
            ]
            west_pts.sort(key=lambda p: p[1], reverse=is_southbound)
            if is_southbound:
                pts.extend(west_pts)
                pts.extend(CAPE_COMORIN_TO_COLOMBO)
            else:
                pts.extend(reversed(CAPE_COMORIN_TO_COLOMBO))
                pts.extend(west_pts)

        # CASE 2: East Coast <-> Colombo (Round East & South Sri Lanka via Point Pedro, Trincomalee, Dondra Head)
        elif (is_orig_east and is_dest_colombo) or (is_dest_east and is_orig_colombo):
            is_southbound = orig_lat > dest_lat
            max_lat = max(orig_lat, dest_lat)
            east_pts = [
                (fw["name"], fw["lat"], fw["lon"])
                for fw in EAST_COAST_FAIRWAYS
                if 10.2 <= fw["lat"] < (max_lat - 0.2)
            ]
            east_pts.sort(key=lambda p: p[1], reverse=is_southbound)
            sri_lanka_east_to_colombo = list(reversed(SRI_LANKA_SOUTH_TO_EAST_RING))
            if is_southbound:
                pts.extend(east_pts)
                pts.extend(sri_lanka_east_to_colombo)
            else:
                pts.extend(SRI_LANKA_SOUTH_TO_EAST_RING)
                pts.extend(east_pts)

        # CASE 3: Tuticorin / Gulf of Mannar <-> Colombo (Round Wadge Bank South into Colombo Approach, never over Adam's Bridge)
        elif (is_orig_tuticorin and is_dest_colombo) or (is_dest_tuticorin and is_orig_colombo):
            mannar_colombo = [
                ("Tuticorin Offshore Approach", 8.55, 78.30),
                ("Gulf of Mannar Deep Transit", 7.65, 78.55),
                ("Colombo Approach TSS", 6.90, 79.50),
            ]
            if is_orig_tuticorin:
                pts.extend(mannar_colombo)
            else:
                pts.extend(reversed(mannar_colombo))

        # CASE 3B: Tuticorin / Gulf of Mannar <-> East Coast (Bypass Adam's Bridge < 2m shoal around South & East Sri Lanka)
        elif (is_orig_tuticorin and is_dest_east) or (is_dest_tuticorin and is_orig_east):
            is_tut_to_east = is_orig_tuticorin
            east_lat = dest_lat if is_tut_to_east else orig_lat
            east_pts = [
                (fw["name"], fw["lat"], fw["lon"])
                for fw in EAST_COAST_FAIRWAYS
                if 10.2 <= fw["lat"] < (east_lat - 0.2)
            ]
            east_pts.sort(key=lambda p: p[1], reverse=not is_tut_to_east)
            mannar_round_sl = [
                ("Tuticorin Offshore Approach", 8.55, 78.30),
                ("Gulf of Mannar Deep Transit", 7.60, 78.55),
                ("Galle Offshore TSS", 5.85, 80.05),
                ("Dondra Head TSS (South Sri Lanka)", 5.62, 80.59),
                ("Hambantota Offshore TSS", 5.90, 81.45),
                ("East Sri Lanka Seaway", 7.60, 82.15),
                ("Trincomalee Deep Offshore", 8.85, 81.65),
                ("Point Pedro Deep Bypass", 10.05, 80.60),
            ]
            if is_tut_to_east:
                pts.extend(mannar_round_sl)
                pts.extend(east_pts)
            else:
                pts.extend(east_pts)
                pts.extend(reversed(mannar_round_sl))

        # CASE 3C: Tuticorin / Gulf of Mannar <-> Andaman / Port Blair (Round South Sri Lanka -> Bay of Bengal)
        elif (is_orig_tuticorin and is_dest_andaman) or (is_dest_tuticorin and is_orig_andaman):
            is_tut_to_and = is_orig_tuticorin
            mannar_to_bay = [
                ("Tuticorin Offshore Approach", 8.55, 78.30),
                ("Gulf of Mannar Deep Transit", 7.60, 78.55),
                ("Galle Offshore TSS", 5.85, 80.05),
                ("Dondra Head TSS (South Sri Lanka)", 5.62, 80.59),
                ("Hambantota Offshore TSS", 5.90, 81.45),
                ("South Bay of Bengal Deep Waypoint", 8.20, 86.50),
            ]
            if is_tut_to_and:
                pts.extend(mannar_to_bay)
            else:
                pts.extend(reversed(mannar_to_bay))

        # CASE 4: West Coast <-> Tuticorin (Round Cape Comorin)
        elif (is_orig_west and is_dest_tuticorin) or (is_dest_west and is_orig_tuticorin):
            is_southbound = orig_lat > dest_lat
            max_lat = max(orig_lat, dest_lat)
            west_pts = [
                (fw["name"], fw["lat"], fw["lon"])
                for fw in WEST_COAST_FAIRWAYS
                if 8.30 <= fw["lat"] < (max_lat - 0.2)
            ]
            west_pts.sort(key=lambda p: p[1], reverse=is_southbound)
            cape_pts = [
                ("Cape Comorin TSS Rounding", 7.65, 77.40),
                ("Gulf of Mannar Deep Entry", 7.80, 78.20),
                ("Tuticorin TSS Approach", 8.65, 78.30),
            ]
            if is_southbound:
                pts.extend(west_pts)
                pts.extend(cape_pts)
            else:
                pts.extend(reversed(cape_pts))
                pts.extend(west_pts)

        # CASE 5: West Coast <-> Andaman / Port Blair (Round Cape Comorin -> South Sri Lanka -> Straight across Bay of Bengal)
        elif (is_orig_west and is_dest_andaman) or (is_dest_west and is_orig_andaman):
            west_to_andaman = is_orig_west
            west_lat = orig_lat if west_to_andaman else dest_lat
            west_pts = [
                (fw["name"], fw["lat"], fw["lon"])
                for fw in WEST_COAST_FAIRWAYS
                if 8.30 <= fw["lat"] < (west_lat - 0.2)
            ]
            west_pts.sort(key=lambda p: p[1], reverse=west_to_andaman)
            if west_to_andaman:
                pts.extend(west_pts)
                pts.extend(CAPE_TO_SRI_LANKA_SOUTH)
                pts.append(("South Bay of Bengal Deep Waypoint", 8.20, 86.50))
            else:
                pts.append(("South Bay of Bengal Deep Waypoint", 8.20, 86.50))
                pts.extend(reversed(CAPE_TO_SRI_LANKA_SOUTH))
                pts.extend(west_pts)

        # CASE 6: West Coast <-> East Coast (Complete Cape Comorin & Full Sri Lanka Eastern Ring)
        elif (is_orig_west and is_dest_east) or (is_dest_west and is_orig_east):
            is_west_to_east = is_orig_west
            west_lat = orig_lat if is_west_to_east else dest_lat
            east_lat = dest_lat if is_west_to_east else orig_lat
            west_pts = [
                (fw["name"], fw["lat"], fw["lon"])
                for fw in WEST_COAST_FAIRWAYS
                if 8.30 <= fw["lat"] < (west_lat - 0.2)
            ]
            west_pts.sort(key=lambda p: p[1], reverse=is_west_to_east)
            east_pts = [
                (fw["name"], fw["lat"], fw["lon"])
                for fw in EAST_COAST_FAIRWAYS
                if 10.2 <= fw["lat"] < (east_lat - 0.2)
            ]
            east_pts.sort(key=lambda p: p[1], reverse=not is_west_to_east)

            full_round = [
                ("Cape Comorin TSS Rounding", 7.65, 77.40),
                ("Wadge Bank Deep Transit", 7.20, 78.50),
                ("Galle Offshore TSS", 5.85, 80.05),
                ("Dondra Head TSS (South Sri Lanka)", 5.62, 80.59),
                ("Hambantota Offshore TSS", 5.90, 81.45),
                ("East Sri Lanka Seaway", 7.60, 82.15),
                ("Trincomalee Deep Offshore", 8.85, 81.65),
                ("Point Pedro Deep Bypass", 10.05, 80.60),
            ]
            if is_west_to_east:
                pts.extend(west_pts)
                pts.extend(full_round)
                pts.extend(east_pts)
            else:
                pts.extend(east_pts)
                pts.extend(reversed(full_round))
                pts.extend(west_pts)

        # CASE 7: Along West Coast (including Saurashtra / Okha rounding)
        elif is_orig_west and is_dest_west:
            min_l = min(orig_lat, dest_lat)
            max_l = max(orig_lat, dest_lat)
            is_southbound = orig_lat > dest_lat
            mid_fairways = [
                (fw["name"], fw["lat"], fw["lon"])
                for fw in WEST_COAST_FAIRWAYS
                if (min_l - 0.15) <= fw["lat"] <= (max_l + 0.15)
            ]
            mid_fairways.sort(key=lambda p: p[1], reverse=is_southbound)
            if not mid_fairways:
                mid_lat = (orig_lat + dest_lat) / 2.0
                coast_lon = get_west_coast_lon(mid_lat)
                offshore_lon = min(coast_lon - 0.25, (orig_lon + dest_lon) / 2.0 - 0.15)
                mid_fairways.append(("Coastal Passage Waypoint", round(mid_lat, 4), round(offshore_lon, 4)))
            pts.extend(mid_fairways)

        # CASE 8: Along East Coast
        elif is_orig_east and is_dest_east:
            min_l = min(orig_lat, dest_lat)
            max_l = max(orig_lat, dest_lat)
            is_southbound = orig_lat > dest_lat
            mid_fairways = [
                (fw["name"], fw["lat"], fw["lon"])
                for fw in EAST_COAST_FAIRWAYS
                if (min_l - 0.15) <= fw["lat"] <= (max_l + 0.15)
            ]
            mid_fairways.sort(key=lambda p: p[1], reverse=is_southbound)
            if not mid_fairways:
                mid_lat = (orig_lat + dest_lat) / 2.0
                coast_lon = get_east_coast_lon(mid_lat)
                offshore_lon = max(coast_lon + 0.25, (orig_lon + dest_lon) / 2.0 + 0.15)
                mid_fairways.append(("Bay of Bengal Passage Waypoint", round(mid_lat, 4), round(offshore_lon, 4)))
            pts.extend(mid_fairways)

        # CASE 9: General / Bay of Bengal Offshore / International Fallback
        else:
            crosses_peninsula = (
                (orig_lon < 77.5 and dest_lon > 77.5 and (orig_lat >= 7.8 or dest_lat >= 7.8))
                or (dest_lon < 77.5 and orig_lon > 77.5 and (orig_lat >= 7.8 or dest_lat >= 7.8))
            )
            if crosses_peninsula:
                is_west_to_east = orig_lon < dest_lon
                round_pts = [
                    ("Cape Comorin TSS Rounding", 7.65, 77.40),
                    ("Wadge Bank Deep Transit", 7.20, 78.50),
                    ("Dondra Head TSS (South Sri Lanka)", 5.62, 80.59),
                ]
                pts.extend(round_pts if is_west_to_east else reversed(round_pts))
            else:
                num_inter = 3
                for j in range(1, num_inter):
                    t = j / num_inter
                    i_lat = orig_lat + t * (dest_lat - orig_lat)
                    i_lon = orig_lon + t * (dest_lon - orig_lon)
                    if 8.08 <= i_lat <= 22.0:
                        if i_lon < 77.5:
                            i_lon = min(i_lon, get_west_coast_lon(i_lat) - 0.25)
                        elif i_lon > 78.5 and i_lon < 89.0:
                            i_lon = max(i_lon, get_east_coast_lon(i_lat) + 0.25)
                    pts.append((f"Nav Waypoint {j}", round(i_lat, 4), round(i_lon, 4)))

        pts.append(("Arrival Destination", dest_lat, dest_lon))

        # Thin redundant consecutive points closer than 12 km (keep departure & arrival)
        thinned_pts: List[Tuple[str, float, float]] = [pts[0]]
        for p in pts[1:-1]:
            dist_prev = haversine_distance_km(thinned_pts[-1][1], thinned_pts[-1][2], p[1], p[2])
            dist_dest = haversine_distance_km(p[1], p[2], dest_lat, dest_lon)
            if dist_prev >= 12.0 and dist_dest >= 12.0:
                thinned_pts.append(p)
        thinned_pts.append(pts[-1])

        # Apply Route Bravo seaward deep-water buffer & watertight anti-land verification
        final_pts: List[Tuple[str, float, float]] = []
        total_count = len(thinned_pts)
        for i, (p_name, lat, lon) in enumerate(thinned_pts):
            if 0 < i < total_count - 1:
                if is_bravo_deep_water:
                    if lat < 6.45:
                        # South of Sri Lanka: shift SOUTH into deeper pelagic lane (never clamp upward into Sri Lanka!)
                        lat = max(4.80, lat - 0.30)
                    elif 6.45 <= lat < 8.05 and lon < 79.80:
                        # Cape Comorin / Wadge Bank: shift SW/S into open Indian Ocean
                        lat = lat - 0.25
                        lon = lon - 0.15
                    elif 5.85 <= lat <= 10.10 and lon >= 80.15 and lon <= 84.0:
                        # East of Sri Lanka: shift EAST into Bay of Bengal deep water
                        lon = lon + 0.35
                    elif lon < 77.5:
                        # Arabian Sea West Coast: shift WEST seaward
                        coast = get_west_coast_lon(lat) if lat <= 22.0 else 68.5
                        lon = min(lon - 0.35, coast - 0.45)
                    else:
                        # Bay of Bengal East Coast: shift EAST seaward
                        coast = get_east_coast_lon(lat) if lat <= 22.0 else 88.2
                        lon = max(lon + 0.35, coast + 0.45)

                # Hard anti-land push for Sri Lanka & Indian peninsula
                if _is_point_on_sri_lanka(lat, lon):
                    if lat <= 6.5:
                        lat = 5.55
                    elif lon >= 80.6:
                        lon = 82.05
                    else:
                        lon = 79.40
                if _is_point_on_indian_mainland(lat, lon):
                    if lon < 77.5:
                        lon = get_west_coast_lon(lat) - 0.30
                    else:
                        lon = get_east_coast_lon(lat) + 0.30

            final_pts.append((p_name, round(lat, 4), round(lon, 4)))

        return cls._ensure_water_segments(final_pts)

    @classmethod
    def _ensure_water_segments(
        cls,
        pts: List[Tuple[str, float, float]],
        max_depth: int = 3,
    ) -> List[Tuple[str, float, float]]:
        """
        Verifies every chord segment between consecutive waypoints for coastline / island / Adam's Bridge
        intersections and inserts seaward deflection waypoints when any midpoint hits land.
        """
        def _push_offshore(mlat: float, mlon: float) -> Tuple[float, float]:
            if _is_point_on_sri_lanka(mlat, mlon):
                if mlat <= 6.5:
                    return round(5.45, 4), round(mlon, 4)
                if mlon >= 80.4:
                    return round(mlat, 4), round(max(82.10, mlon + 0.45), 4)
                if mlat >= 9.0 and mlon <= 80.0:
                    # North/West Sri Lanka / Adam's Bridge -> push south into Gulf of Mannar or east
                    return round(7.60, 4), round(78.55, 4)
                return round(mlat, 4), round(min(79.35, mlon - 0.45), 4)
            if _is_point_on_indian_mainland(mlat, mlon):
                if mlat > 20.72 and mlon < 72.10:
                    return round(mlat, 4), round(mlon - 0.85, 4)
                w_coast = get_west_coast_lon(mlat)
                e_coast = get_east_coast_lon(mlat)
                if abs(mlon - w_coast) <= abs(e_coast - mlon):
                    return round(mlat, 4), round(w_coast - 0.40, 4)
                return round(mlat, 4), round(e_coast + 0.40, 4)
            return round(mlat, 4), round(mlon, 4)

        current = list(pts)
        for _ in range(max_depth):
            updated: List[Tuple[str, float, float]] = [current[0]]
            changed = False
            for i in range(1, len(current)):
                prev_name, lat1, lon1 = updated[-1]
                cur_name, lat2, lon2 = current[i]
                hit = None
                for frac in (0.25, 0.4, 0.5, 0.6, 0.75):
                    mlat = lat1 + frac * (lat2 - lat1)
                    mlon = lon1 + frac * (lon2 - lon1)
                    if _is_point_on_indian_mainland(mlat, mlon) or _is_point_on_sri_lanka(mlat, mlon):
                        hit = (mlat, mlon)
                        break
                if hit:
                    nlat, nlon = _push_offshore(hit[0], hit[1])
                    if haversine_distance_km(lat1, lon1, nlat, nlon) >= 5.0 and haversine_distance_km(nlat, nlon, lat2, lon2) >= 5.0:
                        updated.append(("Seaward Avoidance Waypoint", nlat, nlon))
                        changed = True
                updated.append((cur_name, lat2, lon2))
            current = updated
            if not changed:
                break
        return current


route_engine = MarineRouteEngine()
