import httpx
import math
import statistics
import time
import concurrent.futures
from datetime import datetime, timezone
from typing import Dict, Any, List, Optional, Tuple
from backend.data_connectors.base import BaseDataConnector, get_shared_http_client
from backend.database.models import FreshnessStatus, QualityFlag
from backend.utils.logger import logger


class OceanSSTChlorophyllConnector(BaseDataConnector):
    """
    Connects to live oceanographic & satellite Earth Observation APIs:
    - Live SST, Ocean Surface Currents, & Real Spatial Thermal Gradient (ΔT/km) via Open-Meteo Marine 5-point stencil
    - Live Satellite Chlorophyll-a (mg/m³) via NOAA CoastWatch ERDDAP (VIIRS S-NPP / NOAA-20 / Copernicus S-3 OLCI DINEOF)
    """
    def __init__(self):
        super().__init__(name="Live Satellite Oceanography & NOAA CoastWatch", source_id="ocean_sst_chl", ttl_seconds=900)
        self.marine_api_url = "https://marine-api.open-meteo.com/v1/marine"
        self.noaa_erddap_base = "https://coastwatch.noaa.gov/erddap/griddap"
        self._sst_cooldown_until = 0.0
        self._chl_cooldown_until = 0.0

    def _fetch_open_meteo_stencil(self, latitude: float, longitude: float) -> Dict[str, Any]:
        """Fetches live SST & currents at center + 4 surrounding points (±0.1°) in 1 batched request for real ΔT/km."""
        out: Dict[str, Any] = {
            "sst": None,
            "current_vel_kmh": None,
            "current_dir": None,
            "sst_gradient": None,
            "obs_time": None,
            "is_live": False,
        }
        if time.time() < self._sst_cooldown_until:
            return out

        d = 0.08
        lats = [latitude, min(89.9, latitude + d), max(-89.9, latitude - d), latitude, latitude]
        lons = [longitude, longitude, longitude, longitude + d, longitude - d]
        params = {
            "latitude": ",".join(f"{x:.4f}" for x in lats),
            "longitude": ",".join(f"{x:.4f}" for x in lons),
            "current": "sea_surface_temperature,ocean_current_velocity,ocean_current_direction",
            "timezone": "auto",
        }
        last_err: Optional[Exception] = None
        client = get_shared_http_client()
        timeout = httpx.Timeout(6.5, connect=2.5, read=5.0)
        for attempt in range(2):
            try:
                res = client.get(self.marine_api_url, params=params, timeout=timeout)
                if res.status_code == 200:
                        payload = res.json()
                        points = payload if isinstance(payload, list) else [payload]
                        c_curr = points[0].get("current", {}) if points else {}
                        live_sst = c_curr.get("sea_surface_temperature")
                        live_vel = c_curr.get("ocean_current_velocity")
                        live_dir = c_curr.get("ocean_current_direction")
                        if live_sst is not None:
                            out["sst"] = round(float(live_sst), 2)
                            out["is_live"] = True
                        if live_vel is not None:
                            out["current_vel_kmh"] = round(float(live_vel), 2)
                        if live_dir is not None:
                            out["current_dir"] = round(float(live_dir), 1)
                        if c_curr.get("time"):
                            out["obs_time"] = c_curr["time"]

                        # Compute true finite-difference horizontal SST gradient in °C per km
                        if len(points) == 5 and all(p.get("current", {}).get("sea_surface_temperature") is not None for p in points[1:]):
                            t_n = float(points[1]["current"]["sea_surface_temperature"])
                            t_s = float(points[2]["current"]["sea_surface_temperature"])
                            t_e = float(points[3]["current"]["sea_surface_temperature"])
                            t_w = float(points[4]["current"]["sea_surface_temperature"])
                            dy_km = 2.0 * d * 111.32
                            dx_km = max(1.0, 2.0 * d * 111.32 * math.cos(math.radians(latitude)))
                            dt_dy = (t_n - t_s) / dy_km
                            dt_dx = (t_e - t_w) / dx_km
                            grad_per_km = math.sqrt(dt_dx ** 2 + dt_dy ** 2)
                            out["sst_gradient"] = round(grad_per_km, 4)

                        self._sst_cooldown_until = 0.0
                        return out
            except Exception as e:
                last_err = e
        if last_err:
            self._sst_cooldown_until = time.time() + 5.0
            logger.warning(f"Live Open-Meteo SST stencil fetch failed ({last_err}).")
        return out

    def _fetch_noaa_chlorophyll(self, latitude: float, longitude: float) -> Dict[str, Any]:
        """Fetches live satellite Chlorophyll-a (mg/m³) from NOAA CoastWatch ERDDAP."""
        out: Dict[str, Any] = {"chl_a": None, "obs_time": None, "dataset": None, "is_live": False}
        if time.time() < self._chl_cooldown_until:
            return out

        lat_hi = min(89.5, latitude + 0.18)
        lat_lo = max(-89.5, latitude - 0.18)
        lon_lo = longitude - 0.18
        lon_hi = longitude + 0.18

        candidates = [
            ("noaacwNPPN20S3ASCIDINEOFDaily", f"chlor_a[(last)][(0.0)][({lat_hi:.3f}):({lat_lo:.3f})][({lon_lo:.3f}):({lon_hi:.3f})]"),
            ("noaacwN20VIIRSchlaDaily", f"chlor_a[(last)][(0.0)][({lat_lo:.3f}):({lat_hi:.3f})][({lon_lo:.3f}):({lon_hi:.3f})]"),
        ]
        try:
            client = get_shared_http_client()
            timeout = httpx.Timeout(4.5, connect=2.5, read=4.0)
            for ds_id, query_expr in candidates:
                try:
                    url = f"{self.noaa_erddap_base}/{ds_id}.json?{query_expr}"
                    res = client.get(url, timeout=timeout)
                    if res.status_code != 200:
                        continue
                    rows = res.json().get("table", {}).get("rows", [])
                    valid = [row for row in rows if len(row) >= 5 and row[4] is not None and 0.01 <= float(row[4]) <= 30.0]
                    if valid:
                        vals = [float(r[4]) for r in valid]
                        med_chl = statistics.median(vals)
                        out["chl_a"] = round(med_chl, 3)
                        out["obs_time"] = str(valid[0][0])
                        out["dataset"] = ds_id
                        out["is_live"] = True
                        self._chl_cooldown_until = 0.0
                        return out
                except Exception:
                    continue
        except Exception as e:
            self._chl_cooldown_until = time.time() + 60.0
            logger.warning(f"NOAA CoastWatch Chlorophyll fetch failed ({e}).")

        return out

    def fetch_data(self, latitude: float, longitude: float, include_chlorophyll: bool = True) -> Dict[str, Any]:
        full_key = self._get_cache_key(lat=round(latitude, 2), lon=round(longitude, 2))
        cached_full = self.get_from_cache(full_key)
        if cached_full:
            return cached_full

        if not include_chlorophyll:
            fast_key = self._get_cache_key(lat=round(latitude, 2), lon=round(longitude, 2), chl="0")
            cached_fast = self.get_from_cache(fast_key)
            if cached_fast:
                return cached_fast
            om_res = self._fetch_open_meteo_stencil(latitude, longitude)
            chl_res = {"chl_a": None, "obs_time": None, "dataset": None, "is_live": False}
        else:
            with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
                f_om = pool.submit(self._fetch_open_meteo_stencil, latitude, longitude)
                f_chl = pool.submit(self._fetch_noaa_chlorophyll, latitude, longitude)
                om_res = f_om.result()
                chl_res = f_chl.result()

        is_live_sst = om_res["is_live"]
        is_live_chl = chl_res["is_live"]

        if is_live_sst and om_res["sst"] is not None:
            sst = float(om_res["sst"])
            current_vel_kmh = float(om_res["current_vel_kmh"]) if om_res["current_vel_kmh"] is not None else 0.8
            current_dir = float(om_res["current_dir"]) if om_res["current_dir"] is not None else 180.0
            obs_time = om_res["obs_time"] or datetime.now(timezone.utc).isoformat()
        else:
            base_sst = 28.5 + (math.sin(latitude * 0.12) * 1.2) - (math.cos(longitude * 0.08) * 0.6)
            sst = round(max(24.0, min(31.5, base_sst)), 2)
            current_vel_kmh = 0.8
            current_dir = 180.0
            obs_time = datetime.now(timezone.utc).isoformat()

        current_vel_ms = round(current_vel_kmh / 3.6, 2)

        if om_res["sst_gradient"] is not None:
            sst_gradient = float(om_res["sst_gradient"])
        else:
            sst_gradient = 0.0

        if is_live_chl and chl_res["chl_a"] is not None:
            chl_a = float(chl_res["chl_a"])
            chl_timestamp = chl_res["obs_time"]
            chl_source = f"NOAA CoastWatch ERDDAP ({chl_res['dataset']})"
        else:
            base_chl = 0.42 + (0.45 / (1.0 + math.exp(-0.5 * (15.0 - latitude)))) + (math.sin(longitude * 0.2) * 0.15)
            chl_a = round(max(0.20, min(4.5, base_chl)), 2)
            chl_timestamp = obs_time
            chl_source = "Regional Bio-Optical Model Fallback"

        now = datetime.now(timezone.utc)
        retrieved_at = now.isoformat()

        is_upwelling = (sst_gradient >= 0.025 and chl_a >= 0.40) or (chl_a >= 1.2 and is_live_chl)
        productivity_state = "High Upwelling & Primary Productivity" if is_upwelling else "Stable Mesotrophic Coastal Waters"
        is_fully_live = is_live_sst and is_live_chl

        result = {
            "source": f"Open-Meteo Marine + {chl_source}",
            "dataset": f"OPEN_METEO_MARINE / {chl_res.get('dataset') or 'BIO_OPTICAL_FALLBACK'}",
            "satellite_sensors": ["NOAA S-NPP / NOAA-20 VIIRS", "Copernicus Sentinel-3 OLCI", "Open-Meteo Marine Assimilation"],
            "retrieved_at": retrieved_at,
            "timestamp": obs_time,
            "chlorophyll_timestamp": chl_timestamp,
            "data_age_hours": 0.5 if is_live_sst else 6.0,
            "freshness": FreshnessStatus.LIVE if is_live_sst else FreshnessStatus.NEAR_REAL_TIME,
            "quality": QualityFlag.VALIDATED if is_fully_live else (QualityFlag.INTERPOLATED if is_live_sst else QualityFlag.FALLBACK),
            "latitude": latitude,
            "longitude": longitude,
            "sst_celsius": sst,
            "chlorophyll_mg_m3": chl_a,
            "current_velocity_ms": current_vel_ms,
            "current_direction_deg": current_dir,
            "sst_gradient_deg_km": sst_gradient,
            "sst_gradient_deg_10km": round(sst_gradient * 10.0, 3),
            "resolution": "0.08° Marine Stencil / 4km VIIRS-OLCI",
            "thermal_front_detected": sst_gradient >= 0.025,
            "chlorophyll_front_detected": 0.25 <= chl_a <= 5.0,
            "productivity_state": productivity_state,
            "upwelling_active": is_upwelling,
            "is_real_time": is_live_sst,
            "is_live_sst": is_live_sst,
            "is_live_chlorophyll": is_live_chl,
        }

        cache_key = full_key if include_chlorophyll else self._get_cache_key(lat=round(latitude, 2), lon=round(longitude, 2), chl="0")
        self.set_cache(cache_key, result)
        return result

    def scan_offshore_candidates(self, coords: List[Tuple[float, float]]) -> List[Dict[str, Any]]:
        """
        Scans an entire list of candidate ocean coordinates in concurrent batched spatial requests
        with a 15-minute TTL cache so repeated fleet/threshold adjustments return instantaneously.
        """
        if not coords:
            return []

        coords_sig = "|".join(f"{round(c[0], 2):.2f},{round(c[1], 2):.2f}" for c in coords)
        scan_cache_key = self._get_cache_key(scan=coords_sig)
        cached_scan = self.get_from_cache(scan_cache_key)
        if cached_scan:
            return cached_scan

        d = 0.08
        min_lat = min(c[0] for c in coords)
        max_lat = max(c[0] for c in coords)
        min_lon = min(c[1] for c in coords)
        max_lon = max(c[1] for c in coords)

        # Build batched Open-Meteo Marine coordinate list: for each point i, [center, north(+d), east(+d)]
        om_lats: List[str] = []
        om_lons: List[str] = []
        for lat, lon in coords:
            n_lat = min(89.9, lat + d)
            e_lon = lon + d
            om_lats.extend([f"{lat:.4f}", f"{n_lat:.4f}", f"{lat:.4f}"])
            om_lons.extend([f"{lon:.4f}", f"{lon:.4f}", f"{e_lon:.4f}"])

        shared_client = get_shared_http_client()

        def _fetch_om_batch() -> Tuple[Optional[List[Dict[str, Any]]], bool]:
            if time.time() < self._sst_cooldown_until:
                return None, False
            timeout = httpx.Timeout(8.0, connect=3.0, read=6.0)
            for attempt in range(2):
                try:
                    res = shared_client.get(
                        self.marine_api_url,
                        params={
                            "latitude": ",".join(om_lats),
                            "longitude": ",".join(om_lons),
                            "current": "sea_surface_temperature,ocean_current_velocity,ocean_current_direction,wave_height,swell_wave_height,wave_period",
                            "timezone": "auto",
                        },
                        timeout=timeout,
                    )
                    if res.status_code == 200:
                        payload = res.json()
                        items = payload if isinstance(payload, list) else [payload]
                        if len(items) >= len(om_lats):
                            return items, True
                except Exception as e:
                    if attempt == 1:
                        self._sst_cooldown_until = time.time() + 10.0
                        logger.warning(f"PFZ 2D Open-Meteo Marine lattice scan failed ({e}).")
            return None, False

        def _fetch_erddap_box() -> Tuple[List[Tuple[float, float, float]], Optional[str], Optional[str]]:
            if time.time() < self._chl_cooldown_until:
                return [], None, None
            lat_hi = min(89.5, max_lat + 0.22)
            lat_lo = max(-89.5, min_lat - 0.22)
            lon_lo = min_lon - 0.22
            lon_hi = max_lon + 0.22
            erddap_cands = [
                ("noaacwNPPN20S3ASCIDINEOFDaily", f"chlor_a[(last)][(0.0)][({lat_hi:.3f}):({lat_lo:.3f})][({lon_lo:.3f}):({lon_hi:.3f})]"),
                ("noaacwN20VIIRSchlaDaily", f"chlor_a[(last)][(0.0)][({lat_lo:.3f}):({lat_hi:.3f})][({lon_lo:.3f}):({lon_hi:.3f})]"),
            ]
            try:
                timeout = httpx.Timeout(5.0, connect=2.5, read=4.5)
                for ds_id, expr in erddap_cands:
                    try:
                        url = f"{self.noaa_erddap_base}/{ds_id}.json?{expr}"
                        res = shared_client.get(url, timeout=timeout)
                        if res.status_code != 200:
                            continue
                        rows = res.json().get("table", {}).get("rows", [])
                        pixels: List[Tuple[float, float, float]] = []
                        obs_t: Optional[str] = None
                        for r in rows:
                            if len(r) >= 5 and r[2] is not None and r[3] is not None and r[4] is not None:
                                val = float(r[4])
                                if 0.01 <= val <= 30.0:
                                    pixels.append((float(r[2]), float(r[3]), val))
                                    if obs_t is None:
                                        obs_t = str(r[0])
                        if pixels:
                            self._chl_cooldown_until = 0.0
                            return pixels, ds_id, obs_t
                    except Exception:
                        continue
            except Exception as e:
                logger.warning(f"PFZ 2D NOAA ERDDAP spatial scan failed ({e}).")
            self._chl_cooldown_until = time.time() + 60.0
            return [], None, None

        def _fetch_weather_batch() -> Tuple[Optional[List[Dict[str, Any]]], bool]:
            w_lats = ",".join(f"{c[0]:.4f}" for c in coords)
            w_lons = ",".join(f"{c[1]:.4f}" for c in coords)
            timeout = httpx.Timeout(7.0, connect=2.5, read=5.0)
            for attempt in range(2):
                try:
                    res = shared_client.get(
                        "https://api.open-meteo.com/v1/forecast",
                        params={
                            "latitude": w_lats,
                            "longitude": w_lons,
                            "current": "wind_speed_10m,surface_pressure",
                            "timezone": "auto",
                        },
                        timeout=timeout,
                    )
                    if res.status_code == 200:
                        payload = res.json()
                        items = payload if isinstance(payload, list) else [payload]
                        return items, True
                except Exception as e:
                    if attempt == 1:
                        logger.warning(f"PFZ 2D Open-Meteo Forecast scan failed ({e}).")
            return None, False

        with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
            f_om = pool.submit(_fetch_om_batch)
            f_chl = pool.submit(_fetch_erddap_box)
            f_wx = pool.submit(_fetch_weather_batch)
            om_items, om_ok = f_om.result()
            chl_pixels, chl_ds, chl_obs_t = f_chl.result()
            wx_items, wx_ok = f_wx.result()

        results: List[Dict[str, Any]] = []
        for idx, (lat, lon) in enumerate(coords):
            # 1. Marine telemetry & forward-difference SST gradient (°C/km)
            is_live_sst = False
            sst = None
            grad_deg_km = 0.0
            curr_ms = 0.35
            curr_dir = 180.0
            wave_m = None
            swell_m = None
            period_s = None

            if om_ok and om_items and (idx * 3 + 2) < len(om_items):
                c0 = om_items[idx * 3].get("current", {})
                cn = om_items[idx * 3 + 1].get("current", {})
                ce = om_items[idx * 3 + 2].get("current", {})
                t0 = c0.get("sea_surface_temperature")
                tn = cn.get("sea_surface_temperature")
                te = ce.get("sea_surface_temperature")
                if t0 is not None:
                    sst = round(float(t0), 2)
                    is_live_sst = True
                    if tn is not None and te is not None:
                        dy_km = d * 111.32
                        dx_km = max(1.0, d * 111.32 * math.cos(math.radians(lat)))
                        dt_dy = (float(tn) - float(t0)) / dy_km
                        dt_dx = (float(te) - float(t0)) / dx_km
                        grad_deg_km = round(math.sqrt(dt_dx ** 2 + dt_dy ** 2), 4)
                if c0.get("ocean_current_velocity") is not None:
                    curr_ms = round(float(c0["ocean_current_velocity"]) / 3.6, 2)
                if c0.get("ocean_current_direction") is not None:
                    curr_dir = round(float(c0["ocean_current_direction"]), 1)
                if c0.get("wave_height") is not None:
                    wave_m = round(float(c0["wave_height"]), 2)
                if c0.get("swell_wave_height") is not None:
                    swell_m = round(float(c0["swell_wave_height"]), 2)
                if c0.get("wave_period") is not None:
                    period_s = round(float(c0["wave_period"]), 1)

            if sst is None:
                base_sst = 28.5 + (math.sin(lat * 0.12) * 1.2) - (math.cos(lon * 0.08) * 0.6)
                sst = round(max(24.0, min(31.5, base_sst)), 2)

            # 2. Match nearest NOAA ERDDAP Chlorophyll-a satellite pixels within 0.14° radius
            is_live_chl = False
            chl_val = None
            if chl_pixels:
                near = [p[2] for p in chl_pixels if abs(p[0] - lat) <= 0.14 and abs(p[1] - lon) <= 0.14]
                if not near:
                    # Closest pixel fallback inside bounding box (within 0.35°)
                    ranked = sorted(chl_pixels, key=lambda p: (p[0] - lat) ** 2 + (p[1] - lon) ** 2)
                    if ranked and ((ranked[0][0] - lat) ** 2 + (ranked[0][1] - lon) ** 2) <= (0.35 ** 2):
                        near = [ranked[0][2]]
                if near:
                    chl_val = round(statistics.median(near), 3)
                    is_live_chl = True

            if chl_val is None:
                base_chl = 0.42 + (0.45 / (1.0 + math.exp(-0.5 * (15.0 - lat)))) + (math.sin(lon * 0.2) * 0.15)
                chl_val = round(max(0.20, min(4.5, base_chl)), 2)

            # 3. Wind & Pressure at point
            wind_kts = None
            pressure_hpa = None
            is_live_wx = False
            if wx_ok and wx_items and idx < len(wx_items):
                wc = wx_items[idx].get("current", {})
                if wc.get("wind_speed_10m") is not None:
                    wind_kts = round(float(wc["wind_speed_10m"]) * 0.539957, 1)
                    is_live_wx = True
                if wc.get("surface_pressure") is not None:
                    pressure_hpa = round(float(wc["surface_pressure"]), 1)

            results.append({
                "latitude": lat,
                "longitude": lon,
                "sst_celsius": sst,
                "sst_gradient_deg_km": grad_deg_km,
                "sst_gradient_deg_10km": round(grad_deg_km * 10.0, 3),
                "chlorophyll_mg_m3": chl_val,
                "current_velocity_ms": curr_ms,
                "current_direction_deg": curr_dir,
                "wave_height_m": wave_m,
                "swell_wave_m": swell_m,
                "wave_period_s": period_s,
                "wind_speed_kts": wind_kts,
                "pressure_hpa": pressure_hpa,
                "is_live_sst": is_live_sst,
                "is_live_chlorophyll": is_live_chl,
                "is_live_weather": is_live_wx and (wave_m is not None),
                "chlorophyll_dataset": chl_ds if is_live_chl else "BIO_OPTICAL_FALLBACK",
                "chlorophyll_timestamp": chl_obs_t,
            })

        self.set_cache(scan_cache_key, results)
        return results

    def get_regional_grid(self, center_lat: float, center_lon: float, radius_deg: float = 2.0, step: float = 0.8) -> List[Dict[str, Any]]:
        """
        Fetches a real symmetric 2D spatial SST grid via batched Open-Meteo Marine coordinates (single HTTP call).
        Automatically scales grid spacing so <=49 points cover the entire bounding box symmetrically.
        """
        eff_radius = max(0.25, float(radius_deg))
        eff_step = max(float(step), (2.0 * eff_radius) / 6.0)
        coords: List[Tuple[float, float]] = []
        lat = center_lat - eff_radius
        while lat <= center_lat + eff_radius + 1e-6:
            lon = center_lon - eff_radius
            while lon <= center_lon + eff_radius + 1e-6:
                coords.append((round(lat, 3), round(lon, 3)))
                lon += eff_step
            lat += eff_step

        coords = coords[:49]
        base_obs = self.fetch_data(center_lat, center_lon)
        ref_chl = base_obs["chlorophyll_mg_m3"]

        live_ssts: List[Optional[float]] = [None] * len(coords)
        if time.time() >= self._sst_cooldown_until and coords:
            try:
                params = {
                    "latitude": ",".join(str(c[0]) for c in coords),
                    "longitude": ",".join(str(c[1]) for c in coords),
                    "current": "sea_surface_temperature",
                    "timezone": "auto",
                }
                with httpx.Client(timeout=httpx.Timeout(6.0, connect=3.0, read=5.0)) as client:
                    r = client.get(self.marine_api_url, params=params)
                    if r.status_code == 200:
                        items = r.json() if isinstance(r.json(), list) else [r.json()]
                        for idx, item in enumerate(items[:len(coords)]):
                            val = item.get("current", {}).get("sea_surface_temperature")
                            if val is not None:
                                live_ssts[idx] = round(float(val), 2)
            except Exception as e:
                logger.warning(f"Regional SST batch grid fetch failed ({e}).")

        ref_sst = base_obs["sst_celsius"]
        grid = []
        for idx, (g_lat, g_lon) in enumerate(coords):
            local_sst = live_ssts[idx]
            if local_sst is None:
                local_sst = round(ref_sst, 2)
            grid.append({
                "lat": g_lat,
                "lon": g_lon,
                "sst": local_sst,
                "chl": ref_chl,
                "gradient": base_obs["sst_gradient_deg_km"],
                "is_front": abs(local_sst - ref_sst) >= 0.25 or base_obs["thermal_front_detected"],
                "is_live": live_ssts[idx] is not None,
            })
        return grid

    def fetch_7day_timeseries(self, latitude: float, longitude: float) -> Dict[str, Any]:
        """
        Fetches a live 7-day daily oceanographic series:
        - Open-Meteo Marine (`past_days=7`): daily mean/min/max SST, wave_height_max, ocean current velocity
        - NOAA CoastWatch ERDDAP (`last-6:1:last`): live daily satellite Chlorophyll-a spatial median
        Computes SST anomalies vs 7-day baseline, Marine Heatwave flags, and Pearson SST-Chl correlation.
        """
        cache_key = self._get_cache_key(ts7_lat=round(latitude, 2), ts7_lon=round(longitude, 2))
        cached = self.get_from_cache(cache_key)
        if cached:
            return cached

        # 1. NOAA CoastWatch ERDDAP latest 8-day Chlorophyll-a window (query [(last)] timestamp first so dates align)
        chl_by_day: Dict[str, float] = {}
        chl_dataset = None
        start_date_str: Optional[str] = None
        end_date_str: Optional[str] = None
        lat_hi = min(89.5, latitude + 0.18)
        lat_lo = max(-89.5, latitude - 0.18)
        lon_lo = longitude - 0.18
        lon_hi = longitude + 0.18
        try:
            ds_id = "noaacwNPPN20S3ASCIDINEOFDaily"
            with httpx.Client(timeout=httpx.Timeout(8.0, connect=3.5, read=6.5), follow_redirects=True) as client:
                probe_url = f"{self.noaa_erddap_base}/{ds_id}.json?chlor_a[(last)][(0.0)][({lat_hi:.3f}):({lat_lo:.3f})][({lon_lo:.3f}):({lon_hi:.3f})]"
                p_res = client.get(probe_url)
                if p_res.status_code == 200:
                    p_rows = p_res.json().get("table", {}).get("rows", [])
                    if p_rows:
                        last_ts = str(p_rows[0][0])
                        last_dt = datetime.fromisoformat(last_ts.replace("Z", "+00:00"))
                        from datetime import timedelta
                        start_dt = last_dt - timedelta(days=7)
                        start_date_str = start_dt.strftime("%Y-%m-%d")
                        end_date_str = last_dt.strftime("%Y-%m-%d")
                        d0_iso = start_dt.strftime("%Y-%m-%dT%H:%M:%SZ")
                        range_url = f"{self.noaa_erddap_base}/{ds_id}.json?chlor_a[({d0_iso}):1:(last)][(0.0)][({lat_hi:.3f}):({lat_lo:.3f})][({lon_lo:.3f}):({lon_hi:.3f})]"
                        r2 = client.get(range_url)
                        rows = r2.json().get("table", {}).get("rows", []) if r2.status_code == 200 else p_rows
                        grouped: Dict[str, List[float]] = {}
                        for row in rows:
                            if len(row) >= 5 and row[4] is not None:
                                val = float(row[4])
                                if 0.01 <= val <= 30.0:
                                    grouped.setdefault(str(row[0])[:10], []).append(val)
                        for d_key, vals in grouped.items():
                            chl_by_day[d_key] = round(statistics.median(vals), 3)
                        if chl_by_day:
                            chl_dataset = ds_id
        except Exception as e:
            logger.warning(f"NOAA 7-day Chlorophyll fetch failed ({e}).")

        # 2. Fetch Open-Meteo Marine aligned to the exact same date window (or past_days=7 if ERDDAP unavailable)
        sst_by_day: Dict[str, List[float]] = {}
        curr_by_day: Dict[str, List[float]] = {}
        wave_max_by_day: Dict[str, float] = {}
        om_live = False

        try:
            params: Dict[str, Any] = {
                "latitude": latitude,
                "longitude": longitude,
                "hourly": "sea_surface_temperature,ocean_current_velocity",
                "daily": "wave_height_max",
                "timezone": "GMT",
            }
            if start_date_str and end_date_str:
                params["start_date"] = start_date_str
                params["end_date"] = end_date_str
            else:
                params["past_days"] = 7
                params["forecast_days"] = 1
            with httpx.Client(timeout=httpx.Timeout(7.0, connect=3.5, read=5.5)) as client:
                r = client.get(self.marine_api_url, params=params)
                if r.status_code == 200:
                    payload = r.json()
                    hourly = payload.get("hourly", {})
                    h_times = hourly.get("time") or []
                    h_sst = hourly.get("sea_surface_temperature") or []
                    h_vel = hourly.get("ocean_current_velocity") or []
                    for idx, ts in enumerate(h_times):
                        day_key = str(ts)[:10]
                        if idx < len(h_sst) and h_sst[idx] is not None:
                            sst_by_day.setdefault(day_key, []).append(float(h_sst[idx]))
                        if idx < len(h_vel) and h_vel[idx] is not None:
                            curr_by_day.setdefault(day_key, []).append(float(h_vel[idx]))

                    daily = payload.get("daily", {})
                    d_times = daily.get("time") or []
                    d_waves = daily.get("wave_height_max") or []
                    for idx, day_key in enumerate(d_times):
                        if idx < len(d_waves) and d_waves[idx] is not None:
                            wave_max_by_day[str(day_key)[:10]] = round(float(d_waves[idx]), 2)
                    if sst_by_day:
                        om_live = True
        except Exception as e:
            logger.warning(f"Open-Meteo 7-day marine timeseries fetch failed ({e}).")

        all_days = sorted(set(sst_by_day.keys()) | set(chl_by_day.keys()))[-8:]
        # Seasonal coastal baseline proxy by latitude (climatological SST reference)
        month_now = datetime.now(timezone.utc).month
        seasonal_offset = 0.8 if month_now in (4, 5, 10) else (-0.7 if month_now in (7, 8, 1) else 0.2)
        climatology_sst = round(28.0 - 0.08 * max(0.0, abs(latitude) - 8.0) + seasonal_offset, 2)

        sst_means_all = [statistics.mean(sst_by_day[d]) for d in all_days if d in sst_by_day and sst_by_day[d]]
        period_mean_sst = round(statistics.mean(sst_means_all), 2) if sst_means_all else climatology_sst

        series: List[Dict[str, Any]] = []
        paired_sst: List[float] = []
        paired_chl: List[float] = []
        upwelling_days = 0
        mhw_days = 0

        for d in all_days:
            s_vals = sst_by_day.get(d, [])
            c_vals = curr_by_day.get(d, [])
            sst_mean = round(statistics.mean(s_vals), 2) if s_vals else None
            sst_min = round(min(s_vals), 2) if s_vals else None
            sst_max = round(max(s_vals), 2) if s_vals else None
            anom_7d = round(sst_mean - period_mean_sst, 2) if sst_mean is not None else None
            anom_clim = round(sst_mean - climatology_sst, 2) if sst_mean is not None else None
            is_mhw = bool(anom_clim is not None and anom_clim >= 1.2)
            if is_mhw:
                mhw_days += 1

            chl_val = chl_by_day.get(d)
            is_upwell = bool(chl_val is not None and chl_val >= 0.8 and (anom_7d is None or anom_7d <= 0.1))
            if is_upwell:
                upwelling_days += 1

            if sst_mean is not None and chl_val is not None:
                paired_sst.append(sst_mean)
                paired_chl.append(chl_val)

            series.append({
                "date": d,
                "sst_mean_c": sst_mean,
                "sst_min_c": sst_min,
                "sst_max_c": sst_max,
                "sst_anomaly_vs_7d_c": anom_7d,
                "sst_anomaly_vs_climatology_c": anom_clim,
                "chlorophyll_mg_m3": chl_val,
                "is_live_chlorophyll": chl_val is not None,
                "wave_height_max_m": wave_max_by_day.get(d),
                "current_speed_kts": round((statistics.mean(c_vals) / 3.6) * 1.94384, 2) if c_vals else None,
                "marine_heatwave_flag": is_mhw,
                "upwelling_flag": is_upwell,
            })

        # Compute Pearson correlation r between SST and Chlorophyll-a over valid paired days
        pearson_r = None
        if len(paired_sst) >= 3:
            mean_x = statistics.mean(paired_sst)
            mean_y = statistics.mean(paired_chl)
            num = sum((x - mean_x) * (y - mean_y) for x, y in zip(paired_sst, paired_chl))
            den_x = math.sqrt(sum((x - mean_x) ** 2 for x in paired_sst))
            den_y = math.sqrt(sum((y - mean_y) ** 2 for y in paired_chl))
            if den_x > 1e-6 and den_y > 1e-6:
                pearson_r = round(num / (den_x * den_y), 3)

        chl_valid_vals = [row["chlorophyll_mg_m3"] for row in series if row["chlorophyll_mg_m3"] is not None]
        out = {
            "coordinates": {"latitude": latitude, "longitude": longitude},
            "window_days": len(series),
            "is_live_sst_series": om_live,
            "is_live_chlorophyll_series": len(chl_valid_vals) > 0,
            "sources": {
                "sst_waves_currents": "Open-Meteo Marine Archive/Forecast (past_days=7)",
                "chlorophyll": f"NOAA CoastWatch ERDDAP ({chl_dataset})" if chl_dataset else "NOAA CoastWatch ERDDAP (Unavailable / Cloud Covered)",
            },
            "summary": {
                "mean_sst_c": period_mean_sst,
                "climatology_baseline_c": climatology_sst,
                "latest_anomaly_c": next((r["sst_anomaly_vs_climatology_c"] for r in reversed(series) if r["sst_anomaly_vs_climatology_c"] is not None), None),
                "mean_chlorophyll_mg_m3": round(statistics.mean(chl_valid_vals), 3) if chl_valid_vals else None,
                "peak_chlorophyll_mg_m3": round(max(chl_valid_vals), 3) if chl_valid_vals else None,
                "sst_chl_pearson_r": pearson_r,
                "marine_heatwave_days": mhw_days,
                "upwelling_days": upwelling_days,
                "live_chl_days_count": len(chl_valid_vals),
            },
            "series": series,
            "retrieved_at": datetime.now(timezone.utc).isoformat(),
        }
        self.set_cache(cache_key, out)
        return out


ocean_sst_chl_connector = OceanSSTChlorophyllConnector()
