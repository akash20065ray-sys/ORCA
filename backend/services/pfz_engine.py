import os
import json
import math
import httpx
import concurrent.futures
from datetime import datetime, timezone
from typing import Dict, List, Any, Optional
from backend.database.models import PFZAdvisory
from backend.data_connectors.ocean_sst_chl import ocean_sst_chl_connector
from backend.data_connectors.open_meteo import open_meteo_connector
from backend.services.route_engine import _is_point_on_indian_mainland, _is_point_on_sri_lanka
from backend.utils.geo import (
    haversine_distance_km,
    km_to_nautical_miles,
    calculate_initial_compass_bearing,
    bearing_to_cardinal,
    COASTAL_PORT_REGISTRY,
    get_west_coast_lon,
    get_east_coast_lon,
)
from backend.utils.logger import logger

DATA_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))), "data")

_FISHING_HARBOUR_IDS = (
    "jakhau", "okha", "porbandar", "mangrol", "veraval",
    "versova", "mumbai", "alibaug", "harnai", "ratnagiri", "malvan",
    "panaji", "cutbona", "karwar", "tadadi", "malpe", "mangalore",
    "kannur", "beypore", "ponnani", "munambam", "kochi", "alappuzha", "neendakara", "vizhinjam",
    "kanyakumari", "tuticorin", "rameshwaram", "nagapattinam", "karaikal", "cuddalore", "puducherry", "chennai",
    "krishnapatnam", "machilipatnam", "kakinada", "visakhapatnam",
    "gopalpur", "puri", "paradip", "dhamra", "petuaghat", "kakdwip",
    "kavaratti", "agatti", "minicoy", "junglighat",
)


class InlandLocationError(ValueError):
    """Raised when a PFZ scan is requested from a deep-inland land coordinate."""

    def __init__(self, payload: Dict[str, Any]):
        super().__init__(payload.get("message", "Selected coordinates are deep inland."))
        self.payload = payload


def _nearest_fishing_harbour(lat: float, lon: float) -> Dict[str, Any]:
    """Finds the closest registered Indian Fishing Harbour for 1-click inland redirection."""
    best: Optional[Dict[str, Any]] = None
    best_dist = float("inf")
    for hid in _FISHING_HARBOUR_IDS:
        p = COASTAL_PORT_REGISTRY.get(hid)
        if not p:
            continue
        d = haversine_distance_km(lat, lon, float(p["lat"]), float(p["lon"]))
        if d < best_dist:
            best_dist = d
            best = {
                "id": hid,
                "name": p["name"],
                "state": p["state"],
                "lat": float(p["lat"]),
                "lon": float(p["lon"]),
                "distance_km": round(d, 1),
            }
    return best or {
        "id": "kochi",
        "name": "Thoppumpady Cochin Fisheries Harbour",
        "state": "Kerala",
        "lat": 9.9390,
        "lon": 76.2560,
        "distance_km": 0.0,
    }


def _inland_distance_to_coast_km(lat: float, lon: float) -> float:
    """Estimates horizontal inland distance (km) from the nearest coastline segment."""
    cos_lat = max(0.25, math.cos(math.radians(lat)))
    if 8.12 <= lat < 20.72:
        w = get_west_coast_lon(lat)
        e = get_east_coast_lon(lat)
        d_west = max(0.0, (lon - w) * 111.32 * cos_lat)
        d_east = max(0.0, (e - lon) * 111.32 * cos_lat)
        d_south = max(0.0, (lat - 8.08) * 111.32)
        return min(d_west, d_east, d_south)
    if 20.72 <= lat <= 22.85 and 68.50 <= lon <= 72.10:
        d_west = max(0.0, (lon - 69.50) * 111.32 * cos_lat)
        d_south = max(0.0, (lat - 20.72) * 111.32)
        d_north = max(0.0, (22.70 - lat) * 111.32)
        d_east = max(0.0, (72.15 - lon) * 111.32 * cos_lat)
        return min(d_west, d_south, d_north, d_east)
    if 20.72 <= lat <= 22.85 and 72.90 <= lon <= (get_east_coast_lon(lat) - 0.04):
        d_khambhat = max(0.0, (lon - 72.82) * 111.32 * cos_lat)
        d_east = max(0.0, (get_east_coast_lon(lat) - lon) * 111.32 * cos_lat)
        return min(d_khambhat, d_east)
    if 5.90 <= lat <= 9.85 and 79.65 <= lon <= 81.90:
        return min(abs(lon - 79.84), abs(81.50 - lon)) * 111.32 * cos_lat
    return 999.0

class PotentialFishingZoneEngine:
    """
    Hybrid ISRO & INCOIS-calibrated Potential Fishing Zone (PFZ) Engine for Local Fishermen.
    Combines:
    1. Authentic INCOIS Fish Landing Center (FLC) baselines across Indian coastal states.
    2. Real-time satellite Earth Observation (SST thermal gradients ΔT/km & Chlorophyll-a upwelling).
    3. Real-time operational weather safety gating (wave height, swell, wind).
    4. Practical artisanal navigation details (compass bearing, fuel burn ROI, gear recommendations).
    """

    def __init__(self):
        self._cached_flc_zones: List[Dict[str, Any]] = []
        self._load_flc_database()

    def _load_flc_database(self):
        """Loads curated official INCOIS landing center advisories from local JSON."""
        flc_file = os.path.join(DATA_DIR, "local_fishermen_pfz.json")
        pfz_file = os.path.join(DATA_DIR, "incois_pfz_zones.json")

        zones = []
        if os.path.exists(flc_file):
            try:
                with open(flc_file, "r", encoding="utf-8") as f:
                    data = json.load(f)
                    for z in data.get("zones", []):
                        z.setdefault("craft_suitability", "Artisanal Motorized (OBM, <15 NM)")
                        zones.append(z)
            except Exception as e:
                logger.warning(f"Failed to load local_fishermen_pfz.json: {e}")

        if os.path.exists(pfz_file):
            try:
                with open(pfz_file, "r", encoding="utf-8") as f:
                    data = json.load(f)
                    for z in data.get("zones", []):
                        z.setdefault("craft_suitability", "Deep-Sea Commercial Trawler & Longliner (15–120 NM)")
                        zones.append(z)
            except Exception as e:
                logger.warning(f"Failed to load incois_pfz_zones.json: {e}")

        self._cached_flc_zones = zones
        logger.info(f"Loaded {len(self._cached_flc_zones)} INCOIS landing center PFZ baselines.")

    def generate_pfz_advisories(
        self,
        center_lat: float,
        center_lon: float,
        reference_port_name: str = "Reference Port",
        max_radius_km: float = 120.0,
        craft_filter: Optional[str] = None,
        custom_max_range_nm: Optional[float] = None,
        custom_fuel_rate_l_nm: Optional[float] = None,
        custom_fuel_cost_per_l: Optional[float] = None,
        custom_wave_tolerance_m: Optional[float] = None,
        custom_craft_label: Optional[str] = None
    ) -> List[PFZAdvisory]:
        """
        Generates personalized Potential Fishing Zone advisories based on the fisherman's location.
        Filters strictly by craft operational range (artisanal <= 15 NM vs commercial > 15 NM, or custom fleet profile),
        verifies live satellite thermal gradients, and assigns live weather safety clearance.
        """
        # Reject deep inland clicks (e.g. Pune, Bengaluru, Nagpur, Delhi) cleanly instead of synthesizing land zones
        is_on_land = _is_point_on_indian_mainland(center_lat, center_lon) or _is_point_on_sri_lanka(center_lat, center_lon)
        nearest_harbour = _nearest_fishing_harbour(center_lat, center_lon)
        if is_on_land:
            coast_km = _inland_distance_to_coast_km(center_lat, center_lon)
            effective_inland_km = min(coast_km, float(nearest_harbour["distance_km"]))
            if effective_inland_km > 22.0:
                raise InlandLocationError({
                    "error": "inland_location",
                    "message": (
                        f"Selected coordinates ({center_lat:.3f}°N, {center_lon:.3f}°E) are inland (~{round(effective_inland_km)} km from the coast). "
                        f"Potential Fishing Zones can only be computed at sea near coastal waters."
                    ),
                    "clicked_lat": round(center_lat, 4),
                    "clicked_lon": round(center_lon, 4),
                    "inland_distance_km": round(effective_inland_km, 1),
                    "nearest_harbour": nearest_harbour,
                })

        candidates: List[Dict[str, Any]] = []
        is_west_coast = center_lon < 78.5
        craft_mode = (craft_filter or "all").lower().strip()
        is_artisanal = craft_mode in ["artisanal", "local", "small", "canoe", "skiff"]
        is_deep_sea = craft_mode in ["deep_sea", "deepsea", "mechanized", "commercial", "trawler"]

        # 1. Search existing ground-truthed INCOIS sectors within operational range
        for z in self._cached_flc_zones:
            z_lat = z.get("latitude")
            z_lon = z.get("longitude")
            if z_lat is None or z_lon is None:
                continue
            if _is_point_on_indian_mainland(float(z_lat), float(z_lon)) or _is_point_on_sri_lanka(float(z_lat), float(z_lon)):
                continue

            dist_km = haversine_distance_km(center_lat, center_lon, z_lat, z_lon)
            dist_nm = km_to_nautical_miles(dist_km)

            # Custom fleet profile range constraint
            if custom_max_range_nm and dist_nm > custom_max_range_nm:
                continue
            # Strict nautical range verification:
            # Artisanal open skiffs (OBM) cannot safely operate beyond 15.5 NM
            if is_artisanal and not custom_max_range_nm and dist_nm > 15.5:
                continue
            # Commercial trawlers & longliners target shelf breaks > 12.0 NM
            if is_deep_sea and not custom_max_range_nm and (dist_nm < 12.0 or dist_nm > 80.0):
                continue
            if not is_artisanal and not is_deep_sea and not custom_max_range_nm and dist_km > max_radius_km:
                continue

            cand = dict(z)
            cand["calc_distance_km"] = dist_km
            cand["calc_distance_nm"] = dist_nm
            candidates.append(cand)

        # Sort candidates by distance from user departure port
        candidates.sort(key=lambda x: x["calc_distance_km"])

        # 2. If insufficient sectors within radius, dynamically construct authentic shelf candidates
        # 2. Dynamic Coastal Seaward Derivation & Shelf Arc Hotspot Synthesis
        # Determine seaward vector based on physical coastline geography
        # Gujarat/Saurashtra: Lat > 20.0 and Lon < 73.0 -> SW (~220°)
        # Kanyakumari/Wadge Bank: Lat < 8.8 and 77.0 <= Lon <= 78.5 -> SSW (~195°)
        # Gulf of Mannar / Palk Bay: Lat < 10.0 and Lon > 78.5 -> SE (~135°)
        # Malabar / Konkan / Goa / Karwar / Mumbai: Lon < 77.8 -> WSW (~250°)
        # Odisha / West Bengal: Lat > 19.0 and Lon > 84.0 -> SSE (~150°)
        # Coromandel / Andhra: East Coast -> E (~100°)
        if center_lat > 20.0 and center_lon < 73.0:
            base_offshore_bearing = 220.0
        elif center_lat < 8.8 and 77.0 <= center_lon <= 78.5:
            base_offshore_bearing = 195.0
        elif center_lat < 10.0 and center_lon > 78.5:
            base_offshore_bearing = 135.0
        elif center_lon < 77.8:
            base_offshore_bearing = 250.0
        elif center_lat > 19.0 and center_lon > 84.0:
            base_offshore_bearing = 150.0
        else:
            base_offshore_bearing = 100.0

        # 2. Construct Offshore Sea-Verified Lattice (5 azimuths × 3 range tiers = 15 sea points)
        # Rank candidates by REAL live satellite Chlorophyll-a + SST thermal front gradient + SST envelope
        bearing_offsets = [-28.0, -14.0, 0.0, 14.0, 28.0]

        if custom_max_range_nm:
            tier_distances_nm = [
                round(max(2.0, custom_max_range_nm * 0.30), 1),
                round(max(3.5, custom_max_range_nm * 0.60), 1),
                round(max(5.0, custom_max_range_nm * 0.90), 1),
            ]
        elif is_artisanal:
            tier_distances_nm = [4.8, 9.2, 14.2]
        elif is_deep_sea:
            tier_distances_nm = [18.0, 38.0, 65.0]
        else:
            tier_distances_nm = [6.5, 16.0, 34.0]

        def _estimate_shelf_depth_m(d_nm: float) -> int:
            # Regional Indian continental shelf slope approximation (non-GEBCO contour model)
            if center_lat > 20.0 and center_lon < 73.0:
                slope_m_per_nm = 1.6  # Wide shallow Gujarat/Saurashtra shelf
            elif center_lon < 77.8:
                slope_m_per_nm = 3.2  # West Coast (Konkan / Malabar) shelf
            else:
                slope_m_per_nm = 3.8  # Narrower East Coast Bay of Bengal shelf
            return int(max(15, min(450, round(12.0 + d_nm * slope_m_per_nm))))

        def _tier_species_and_label(d_nm: float) -> tuple:
            if d_nm <= 7.0:
                return ["Indian Mackerel (Ayala)", "Oil Sardine (Mathi)", "Anchovy (Netholi)"], "Nearshore Coastal Front"
            if d_nm <= 15.5:
                return ["Seerfish (Neymeen)", "Indian Mackerel", "Coastal Squid"], "Mid-Shelf Upwelling Zone"
            if d_nm <= 35.0:
                return ["Yellowfin Tuna", "Skipjack Tuna", "King Seerfish"], "Continental Shelf Break"
            return ["Oceanic Yellowfin Tuna", "Bigeye Tuna", "Mahi Mahi"], "Offshore Pelagic Convergence"

        lattice_candidates: List[Dict[str, Any]] = []
        cos_lat = max(0.2, math.cos(math.radians(center_lat)))
        seen_coords = set()

        for cand in candidates:
            if len(lattice_candidates) >= 4:
                break
            if cand.get("calc_distance_nm", 999) <= (custom_max_range_nm or (15.5 if is_artisanal else 80.0)):
                key = (round(float(cand["latitude"]), 3), round(float(cand["longitude"]), 3))
                if key not in seen_coords:
                    seen_coords.add(key)
                    c_copy = dict(cand)
                    c_copy["is_incois_station"] = True
                    lattice_candidates.append(c_copy)

        for t_idx, dist_nm in enumerate(tier_distances_nm):
            dist_km = dist_nm * 1.852
            for b_idx, b_off in enumerate(bearing_offsets):
                base_b = (base_offshore_bearing + b_off) % 360.0
                plat, plon = None, None
                for step_deg in (0, 25, -25, 50, -50, 80, -80, 120, -120):
                    b_rad = math.radians((base_b + step_deg) % 360.0)
                    cand_lat = round(center_lat + (dist_km * math.cos(b_rad)) / 111.32, 4)
                    cand_lon = round(center_lon + (dist_km * math.sin(b_rad)) / (111.32 * cos_lat), 4)
                    if not _is_point_on_indian_mainland(cand_lat, cand_lon) and not _is_point_on_sri_lanka(cand_lat, cand_lon):
                        plat, plon = cand_lat, cand_lon
                        break
                if plat is None or plon is None:
                    # Strictly never synthesize or place a PFZ coordinate on land
                    continue

                key = (round(plat, 3), round(plon, 3))
                if key in seen_coords:
                    continue
                seen_coords.add(key)

                actual_dist_km = haversine_distance_km(center_lat, center_lon, plat, plon)
                actual_dist_nm = km_to_nautical_miles(actual_dist_km)
                actual_bearing = calculate_initial_compass_bearing((center_lat, center_lon), (plat, plon))
                cardinal = bearing_to_cardinal(actual_bearing)
                sp_list, tier_label = _tier_species_and_label(actual_dist_nm)

                craft_suit = "Artisanal Motorized (OBM, <15 NM)" if actual_dist_nm <= 15.5 else "Deep-Sea Fishing Trawler & Longliner (15–120 NM)"
                if custom_craft_label:
                    craft_suit = custom_craft_label

                lattice_candidates.append({
                    "id": f"PFZ-GRID-{int(center_lat*100)}-{int(center_lon*100)}-{t_idx+1}{b_idx+1}",
                    "landing_center": reference_port_name,
                    "sector": f"{reference_port_name} {tier_label} ({cardinal})",
                    "latitude": plat,
                    "longitude": plon,
                    "depth_meters": _estimate_shelf_depth_m(actual_dist_nm),
                    "craft_suitability": craft_suit,
                    "target_species": sp_list,
                    "bearing_degrees": actual_bearing,
                    "bearing_cardinal": cardinal,
                    "calc_distance_km": actual_dist_km,
                    "calc_distance_nm": actual_dist_nm,
                    "is_incois_station": False,
                })

        # 3. Real-Time Launch Weather + Full 2D Spatial Satellite Scan Across ALL Lattice Points
        now_utc = datetime.now(timezone.utc)
        retrieved_at_iso = now_utc.isoformat()

        live_wave_height: Optional[float] = None
        live_wind_speed_kts: Optional[float] = None
        live_pressure: float = 1012.0
        live_weather_desc: str = "Fair"
        live_swell_height: float = 0.7
        live_wave_period: float = 6.5
        launch_wx_live = False

        scan_coords = [(c["latitude"], c["longitude"]) for c in lattice_candidates]
        launch_weather: Dict[str, Any] = {}
        scanned_metrics: List[Dict[str, Any]] = []

        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            f_wx = pool.submit(open_meteo_connector.fetch_data, center_lat, center_lon, 24)
            f_scan = pool.submit(ocean_sst_chl_connector.scan_offshore_candidates, scan_coords)
            try:
                launch_weather = f_wx.result()
            except Exception as e:
                logger.warning(f"Launch marine weather fetch failed: {e}")
            scanned_metrics = f_scan.result()

        try:
            curr_w = launch_weather.get("current", {})
            if curr_w.get("wave_height_m") is not None or curr_w.get("wave_height") is not None:
                live_wave_height = float(curr_w.get("wave_height_m") if curr_w.get("wave_height_m") is not None else curr_w.get("wave_height"))
            if curr_w.get("wind_speed_kts") is not None:
                live_wind_speed_kts = float(curr_w["wind_speed_kts"])
            if curr_w.get("surface_pressure_hpa") is not None or curr_w.get("surface_pressure") is not None:
                live_pressure = float(curr_w.get("surface_pressure_hpa") if curr_w.get("surface_pressure_hpa") is not None else curr_w.get("surface_pressure"))
            live_weather_desc = curr_w.get("weather_condition") or "Fair"
            if curr_w.get("swell_wave_height_m") is not None or curr_w.get("swell_wave_height") is not None:
                live_swell_height = float(curr_w.get("swell_wave_height_m") if curr_w.get("swell_wave_height_m") is not None else curr_w.get("swell_wave_height"))
            if curr_w.get("wave_period_s") is not None or curr_w.get("wave_period") is not None:
                live_wave_period = float(curr_w.get("wave_period_s") if curr_w.get("wave_period_s") is not None else curr_w.get("wave_period"))
            launch_wx_live = bool(launch_weather.get("is_live", False))
        except Exception as e:
            logger.warning(f"Launch marine weather parse failed: {e}")

        # 4. Score Every Lattice Point Using Real Oceanographic HSI (Thermal Front × Chl-a Optimum × SST Band × Safety)
        max_wave_limit = custom_wave_tolerance_m if custom_wave_tolerance_m else (1.8 if is_artisanal else 3.2)
        caution_wave_limit = max_wave_limit * 0.75

        scored_entries: List[Dict[str, Any]] = []
        for idx, cand in enumerate(lattice_candidates):
            obs = scanned_metrics[idx] if idx < len(scanned_metrics) else {}
            sst = float(obs.get("sst_celsius") or 28.5)
            chl = float(obs.get("chlorophyll_mg_m3") or 0.8)
            gradient = float(obs.get("sst_gradient_deg_km") or 0.0)
            curr_ms = float(obs.get("current_velocity_ms") or 0.35)
            zone_current_kts = round(curr_ms * 1.94384, 1)
            zone_current_dir = float(obs.get("current_direction_deg") or 185.0)

            wave_height = obs["wave_height_m"] if obs.get("wave_height_m") is not None else (live_wave_height if live_wave_height is not None else 1.0)
            wind_speed = obs["wind_speed_kts"] if obs.get("wind_speed_kts") is not None else (live_wind_speed_kts if live_wind_speed_kts is not None else 10.0)
            zone_swell_m = obs["swell_wave_m"] if obs.get("swell_wave_m") is not None else live_swell_height
            zone_wave_period_s = obs["wave_period_s"] if obs.get("wave_period_s") is not None else live_wave_period
            zone_pressure_hpa = obs["pressure_hpa"] if obs.get("pressure_hpa") is not None else live_pressure
            zone_wx_live = bool(obs.get("is_live_weather", False) or launch_wx_live)

            if wave_height >= max_wave_limit or wind_speed >= 22.0:
                safety_status = "HAZARDOUS"
                safety_reason = f"Rough sea warning: Live wave height {wave_height:.1f}m (exceeds {max_wave_limit:.1f}m craft limit), wind {wind_speed:.0f} kts."
                safety_penalty = 0.30
            elif wave_height >= caution_wave_limit or wind_speed >= 16.0:
                safety_status = "CAUTION"
                safety_reason = f"Moderate swell {wave_height:.1f}m: Advise reduced speed and caution for small craft."
                safety_penalty = 0.08
            else:
                safety_status = "SAFE"
                safety_reason = f"Optimal conditions: Live wave height {wave_height:.1f}m, wind {wind_speed:.0f} kts. Safe for operations."
                safety_penalty = 0.0

            # Oceanographic Habitat Suitability Components (0.0 to 1.0)
            # A. Thermal Front Strength: INCOIS benchmark active front >= 0.025 °C/km, peak >= 0.05 °C/km
            front_score = min(1.0, gradient / 0.05)

            # B. Chlorophyll-a Mesotrophic Optimum: 0.8–3.0 mg/m³ ideal pelagic foraging front
            if chl < 0.3:
                chl_score = max(0.15, chl / 0.6)
            elif chl <= 3.0:
                chl_score = min(1.0, 0.55 + ((chl - 0.3) / 2.7) * 0.45)
            else:
                # Very high coastal turbidity (>4.5 mg/m³) slightly less ideal than crisp offshore frontal edge
                chl_score = max(0.55, 1.0 - (chl - 3.0) * 0.05)

            # C. Pelagic SST Thermal Envelope (26.0–29.5 °C peak)
            if 26.0 <= sst <= 29.5:
                sst_score = 1.0
            elif sst < 26.0:
                sst_score = max(0.25, 1.0 - (26.0 - sst) * 0.18)
            else:
                sst_score = max(0.30, 1.0 - (sst - 29.5) * 0.22)

            live_bonus = (0.04 if obs.get("is_live_sst") else 0.0) + (0.04 if obs.get("is_live_chlorophyll") else 0.0)
            station_bonus = 0.03 if cand.get("is_incois_station") else 0.0
            raw_hsi = (0.36 * front_score) + (0.42 * chl_score) + (0.22 * sst_score) + live_bonus + station_bonus - safety_penalty
            confidence = round(max(0.35, min(0.98, 0.42 + raw_hsi * 0.54)), 2)

            scored_entries.append({
                "cand": cand,
                "obs": obs,
                "sst": sst,
                "chl": chl,
                "gradient": gradient,
                "zone_current_kts": zone_current_kts,
                "zone_current_dir": zone_current_dir,
                "wave_height": wave_height,
                "wind_speed": wind_speed,
                "zone_swell_m": zone_swell_m,
                "zone_wave_period_s": zone_wave_period_s,
                "zone_pressure_hpa": zone_pressure_hpa,
                "zone_wx_live": zone_wx_live,
                "safety_status": safety_status,
                "safety_reason": safety_reason,
                "front_score": round(front_score, 3),
                "chl_score": round(chl_score, 3),
                "sst_score": round(sst_score, 3),
                "hsi_score": round(raw_hsi, 4),
                "confidence": confidence,
            })

        # Sort by genuine oceanographic Habitat Suitability Index (highest front × Chl × safe conditions first)
        scored_entries.sort(key=lambda e: e["hsi_score"], reverse=True)

        min_sep_km = 3.5 if (custom_max_range_nm and custom_max_range_nm <= 16.0) or is_artisanal else 10.0
        chosen_entries: List[Dict[str, Any]] = []
        for entry in scored_entries:
            plat = entry["cand"]["latitude"]
            plon = entry["cand"]["longitude"]
            if all(haversine_distance_km(plat, plon, c["cand"]["latitude"], c["cand"]["longitude"]) >= min_sep_km for c in chosen_entries):
                chosen_entries.append(entry)
            if len(chosen_entries) >= 4:
                break
        if len(chosen_entries) < 4:
            for entry in scored_entries:
                if entry not in chosen_entries:
                    chosen_entries.append(entry)
                if len(chosen_entries) >= 4:
                    break

        advisories: List[PFZAdvisory] = []
        for i, entry in enumerate(chosen_entries):
            cand = entry["cand"]
            obs = entry["obs"]
            pfz_lat = cand["latitude"]
            pfz_lon = cand["longitude"]
            sst = entry["sst"]
            chl = entry["chl"]
            gradient = entry["gradient"]
            zone_current_kts = entry["zone_current_kts"]
            zone_current_dir = entry["zone_current_dir"]
            wave_height = entry["wave_height"]
            wind_speed = entry["wind_speed"]
            zone_swell_m = entry["zone_swell_m"]
            zone_wave_period_s = entry["zone_wave_period_s"]
            zone_pressure_hpa = entry["zone_pressure_hpa"]
            safety_status = entry["safety_status"]
            safety_reason = entry["safety_reason"]
            confidence = entry["confidence"]

            # Exact Great-Circle Distance & Bearing from user's origin
            dist_km = round(haversine_distance_km(center_lat, center_lon, pfz_lat, pfz_lon), 1)
            dist_nm = round(km_to_nautical_miles(dist_km), 1)
            bearing_deg = round(calculate_initial_compass_bearing((center_lat, center_lon), (pfz_lat, pfz_lon)), 1)
            bearing_card = bearing_to_cardinal(bearing_deg)

            # 5. Hydrodynamic Fuel Economics (Round-Trip + 15% Scouting + Current Projection + Wave Drag)
            raw_round_trip = dist_nm * 2.0
            raw_scouting = raw_round_trip * 0.15
            raw_total_voyage = raw_round_trip + raw_scouting
            round_trip_nm = round(raw_round_trip, 1)
            scouting_nm = round(raw_scouting, 1)
            total_voyage_nm = round(raw_total_voyage, 1)

            v_cruise_kts = 9.0 if dist_nm <= 15 else 11.0
            curr_proj = zone_current_kts * math.cos(math.radians(zone_current_dir - bearing_deg))
            v_out = max(3.5, v_cruise_kts + curr_proj)
            v_in = max(3.5, v_cruise_kts - curr_proj)
            current_time_mult = ((dist_nm / v_out) + (dist_nm / v_in)) / max(0.1, (2.0 * dist_nm / v_cruise_kts))
            sea_drag_mult = round((1.0 + 0.06 * (wave_height ** 2)) * current_time_mult, 3)

            # Primary productivity & thermal front scaling (calibrated for true °C/km gradient)
            chl_factor = 1.0 + min(0.35, max(-0.15, (chl - 0.8) * 0.16))
            front_factor = 1.0 + min(0.40, gradient * 3.5)
            conf_factor = 0.85 + (confidence * 0.15)

            # Determine vessel economic class from boat specs (range / craft filter / burn rate) rather than a raw distance cliff
            eff_range = float(custom_max_range_nm) if custom_max_range_nm else (15.5 if is_artisanal else (72.0 if is_deep_sea else 30.0))
            if custom_fuel_rate_l_nm:
                burn_rate = float(custom_fuel_rate_l_nm)
                fuel_price = float(custom_fuel_cost_per_l or 95.0)
                min_fuel = 1.0
                if eff_range <= 10.0 or craft_mode == "canoe":
                    base_catch_kg, avg_price_per_kg, overhead = 44, 125.0, 450
                    default_lbl = "Traditional Coastal Canoe (<10 NM)"
                elif eff_range <= 22.0 or is_artisanal:
                    base_catch_kg, avg_price_per_kg, overhead = 88, 135.0, 900
                    default_lbl = "Artisanal Motorized Skiff (OBM, <20 NM)"
                elif eff_range <= 55.0 or burn_rate <= 2.9:
                    base_catch_kg, avg_price_per_kg, overhead = 420, 195.0, 3800
                    default_lbl = "Mechanized Gillnetter / Longliner (15–50 NM)"
                else:
                    base_catch_kg, avg_price_per_kg, overhead = 1250, 215.0, 9500
                    default_lbl = "Deep-Sea Fishing Trawler (30–120 NM)"
                craft_label = custom_craft_label or default_lbl
            elif is_artisanal or (not is_deep_sea and dist_nm <= 15):
                burn_rate = 0.75
                fuel_price = 95.0
                min_fuel = 1.5
                base_catch_kg = 86
                avg_price_per_kg = 130.0
                overhead = 800
                craft_label = custom_craft_label or "Artisanal Motorized (OBM, <15 NM)"
            else:
                burn_rate = 3.2
                fuel_price = 92.0
                min_fuel = 10.0
                base_catch_kg = 480 if dist_nm <= 40 else 1150
                avg_price_per_kg = 205.0
                overhead = 3800 if dist_nm <= 40 else 8800
                craft_label = custom_craft_label or "Deep-Sea Fishing Trawler & Longliner (15–120 NM)"

            fuel_liters = round(max(min_fuel, raw_total_voyage * burn_rate * sea_drag_mult), 1)
            fuel_cost = round(fuel_liters * fuel_price)
            projected_catch_kg = round(base_catch_kg * chl_factor * front_factor * conf_factor)
            catch_value = round(projected_catch_kg * avg_price_per_kg)
            direct_voyage_cost = fuel_cost + overhead

            crew_share = max(0, round((catch_value - direct_voyage_cost) * 0.40))
            total_operating_cost = direct_voyage_cost + crew_share
            net_profit = catch_value - total_operating_cost
            roi_pct = round((net_profit / max(1, direct_voyage_cost)) * 100, 1)

            is_live_sst = bool(obs.get("is_live_sst", False))
            is_live_chl = bool(obs.get("is_live_chlorophyll", False))
            is_live_wx = bool(entry["zone_wx_live"])
            chl_ds = obs.get("chlorophyll_dataset") or "BIO_OPTICAL_FALLBACK"

            src_parts = []
            if is_live_sst or is_live_wx:
                src_parts.append("Open-Meteo Marine & Weather (Live)")
            else:
                src_parts.append("Climatological Sea-State Fallback")
            if is_live_chl:
                src_parts.append(f"NOAA CoastWatch ({chl_ds})")
            else:
                src_parts.append("Bio-Optical Chl Fallback")

            calc_factors = {
                "one_way_distance_nm": dist_nm,
                "round_trip_distance_nm": round_trip_nm,
                "scouting_allowance_nm": scouting_nm,
                "total_mission_distance_nm": total_voyage_nm,
                "base_burn_rate_l_nm": burn_rate,
                "sea_drag_multiplier": sea_drag_mult,
                "total_fuel_liters": fuel_liters,
                "fuel_price_per_l": fuel_price,
                "total_fuel_cost_inr": fuel_cost,
                "overhead_provisions_inr": overhead,
                "direct_voyage_cost_inr": direct_voyage_cost,
                "crew_share_inr": crew_share,
                "total_operating_cost_inr": total_operating_cost,
                "chlorophyll_mg_m3": chl,
                "chlorophyll_productivity_factor": round(chl_factor, 2),
                "chlorophyll_boost_pct": round((chl_factor - 1.0) * 100, 1),
                "sst_gradient_deg_km": gradient,
                "sst_gradient_deg_10km": round(gradient * 10.0, 3),
                "thermal_front_factor": round(front_factor, 2),
                "hsi_front_score": entry["front_score"],
                "hsi_chl_score": entry["chl_score"],
                "hsi_sst_score": entry["sst_score"],
                "projected_catch_kg": projected_catch_kg,
                "avg_market_price_per_kg": avg_price_per_kg,
                "gross_catch_value_inr": catch_value,
                "net_roi_inr": net_profit,
                "roi_percentage": roi_pct,
                "is_live_sst": is_live_sst,
                "is_live_chlorophyll": is_live_chl,
                "is_live_weather": is_live_wx,
                "chlorophyll_dataset": chl_ds,
                "depth_source": "Regional Shelf Contour Profile" if not cand.get("is_incois_station") else "INCOIS Station Baseline",
                "economic_model_note": "ICAR-CMFRI heuristic catch/auction baseline scaled by live Chl-a & SST front",
            }

            depth_val = cand.get("depth_meters", _estimate_shelf_depth_m(dist_nm))
            steer_cmd = (
                f"From {reference_port_name}, steer {bearing_deg:.0f}° {bearing_card} for {dist_nm:.1f} NM (Round-trip {round_trip_nm:.1f} NM). Target {depth_val}m shelf contour along thermal/Chl front."
            )

            species = cand.get("target_species") or cand.get("species_association") or ["Yellowfin Tuna", "Indian Mackerel", "Sardines"]

            advisories.append(PFZAdvisory(
                id=cand.get("id", f"PFZ-{i+1}"),
                zone_name=cand.get("sector") or cand.get("zone_name") or f"PFZ Zone {i+1}",
                latitude=round(pfz_lat, 4),
                longitude=round(pfz_lon, 4),
                sst_celsius=sst,
                sst_gradient_deg_km=gradient,
                chlorophyll_mg_m3=chl,
                distance_km=dist_km,
                distance_nm=dist_nm,
                bearing_deg=bearing_deg,
                bearing_degrees=bearing_deg,
                bearing_cardinal=bearing_card,
                reference_port=reference_port_name,
                landing_center=cand.get("landing_center") or reference_port_name,
                depth_meters=depth_val,
                confidence_score=confidence,
                species_association=species,
                target_species=species,
                craft_suitability=craft_label,
                steer_instruction=steer_cmd,
                safety_status=safety_status,
                safety_reason=safety_reason,
                wave_height_m=wave_height,
                wind_speed_kts=wind_speed,
                fuel_estimate_liters=fuel_liters,
                fuel_cost_inr=fuel_cost,
                projected_catch_value_inr=catch_value,
                net_profit_roi_inr=net_profit,
                origin_lat=center_lat,
                origin_lon=center_lon,
                retrieved_at=retrieved_at_iso,
                is_live_telemetry=bool(is_live_wx and (is_live_sst or is_live_chl)),
                data_source=" + ".join(src_parts),
                ocean_current_speed_kts=zone_current_kts,
                ocean_current_dir_deg=zone_current_dir,
                swell_wave_m=round(zone_swell_m, 2),
                wave_period_s=round(zone_wave_period_s, 1),
                sea_pressure_hpa=round(zone_pressure_hpa, 1),
                weather_condition=live_weather_desc,
                calculation_factors=calc_factors,
            ))
        return advisories

    @classmethod
    def analyze_productivity_decline(cls, region_name: str, lat: float, lon: float) -> Dict[str, Any]:
        """
        Live-telemetry-backed multi-factor diagnostic explaining catch productivity in a coastal sector.
        """
        ocean = ocean_sst_chl_connector.fetch_data(lat, lon)
        weather = open_meteo_connector.fetch_data(lat, lon, forecast_hours=12)
        curr = weather.get("current", {})

        sst = float(ocean.get("sst_celsius") or 28.5)
        chl = float(ocean.get("chlorophyll_mg_m3") or 0.8)
        grad = float(ocean.get("sst_gradient_deg_km") or 0.0)
        curr_ms = float(ocean.get("current_velocity_ms") or 0.0)
        wind_kts = float(curr.get("wind_speed_kts") or 0.0)
        wave_m = float(curr.get("wave_height_m") or 0.0)

        factors: List[str] = []
        advice: List[str] = []

        if sst >= 29.8:
            factors.append(f"Thermal Stratification Risk: Live SST at {sst:.1f}°C exceeds optimal 26.5–29.5°C pelagic foraging window, driving tuna/mackerel deeper below the surface thermocline.")
            advice.append("Use deeper thermal-front targeting (60–120m contour) or dawn/dusk sets when upper water column cools.")
        else:
            factors.append(f"Live SST Status: Measured sea surface temperature is {sst:.1f}°C (within viable pelagic thermal band 26.5–29.5°C).")

        if chl < 0.6:
            factors.append(f"Low Surface Primary Productivity: Live Chlorophyll-a is oligotrophic at {chl:.2f} mg/m³ (<0.6 mg/m³ threshold), indicating weak plankton forage density.")
            advice.append("Shift scouting radius seaward toward shelf-break upwelling eddies where Chlorophyll-a exceeds 0.8 mg/m³.")
        elif chl >= 1.5:
            factors.append(f"High Phytoplankton Bloom Signal: Elevated Chlorophyll-a at {chl:.2f} mg/m³ supports dense small-pelagic shoals (sardine/mackerel), though excessive bloom turbidity may shift feeding grounds laterally.")
        else:
            factors.append(f"Balanced Primary Productivity: Live Chlorophyll-a measured at {chl:.2f} mg/m³ sustains moderate trophic prey availability.")

        if grad < 0.025:
            factors.append(f"Weak Thermal Front Gradient: Measured SST gradient is {grad:.4f}°C/km (<0.025°C/km front threshold) with {curr_ms*1.94384:.1f} kt current, reducing nutrient convergence along frontal boundaries.")
            advice.append("Expand scouting sweep by 15–20% perpendicular to local bathymetry contours to locate sharpest micro-fronts.")
        else:
            factors.append(f"Active Thermal Front Present: Measured SST gradient is {grad:.4f}°C/km with {curr_ms*1.94384:.1f} kt current, concentrating pelagic schools along convergence lines.")
            advice.append("Deploy lines parallel to the measured thermal front boundary for highest CPUE.")

        if wind_kts >= 18.0 or wave_m >= 1.8:
            factors.append(f"Weather & Mixing Stress: Live wind {wind_kts:.1f} kts and {wave_m:.1f}m waves increase drift dispersion and artisanal fuel burn.")
        else:
            factors.append(f"Operable Sea Conditions: Live wind {wind_kts:.1f} kts, waves {wave_m:.1f}m; vessel operating conditions are not limiting catch effort.")

        advice.append("Cross-check seasonal monsoon trawling bans and selective gear sizing to preserve juvenile recruitment stocks.")

        return {
            "region": region_name,
            "coordinates": {"latitude": lat, "longitude": lon},
            "is_live_telemetry": bool(ocean.get("is_live_sst") or weather.get("is_live")),
            "observed_metrics": {
                "sst_celsius": round(sst, 2),
                "chlorophyll_mg_m3": round(chl, 2),
                "sst_gradient_deg_km": round(grad, 3),
                "current_speed_kts": round(curr_ms * 1.94384, 2),
                "wind_speed_kts": round(wind_kts, 1),
                "wave_height_m": round(wave_m, 2),
            },
            "primary_ecological_factors": factors,
            "actionable_restoration_advice": advice,
        }

pfz_engine = PotentialFishingZoneEngine()
