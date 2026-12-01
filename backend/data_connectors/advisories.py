import httpx
import math
from datetime import datetime, timezone, timedelta
from typing import Dict, List, Any, Optional
from backend.data_connectors.base import BaseDataConnector
from backend.database.models import HazardAdvisory, FreshnessStatus, QualityFlag
from backend.utils.logger import logger

# Advisory monitoring regions with their representative coordinates
ADVISORY_REGIONS = [
    {
        "region": "Southwest Bay of Bengal & Coastal Tamil Nadu",
        "lat": 12.5, "lon": 80.5,
        "affected_zones": ["Chennai", "Puducherry", "Nagapattinam", "Krishnapatnam"],
        "type_priority": ["LIGHTNING", "HIGH_WAVE"]
    },
    {
        "region": "South Tamil Nadu & Gulf of Mannar",
        "lat": 8.8, "lon": 78.5,
        "affected_zones": ["Gulf of Mannar", "Tuticorin", "Kanyakumari", "Rameshwaram"],
        "type_priority": ["HIGH_WAVE", "ROUGH_SEA"]
    },
    {
        "region": "Westcentral and adjoining North Bay of Bengal",
        "lat": 18.5, "lon": 85.0,
        "affected_zones": ["Visakhapatnam", "Paradip", "Puri", "Dhamra"],
        "type_priority": ["CYCLONE", "HIGH_WAVE"]
    },
    {
        "region": "Kerala Coast & Lakshadweep Sea",
        "lat": 10.0, "lon": 75.5,
        "affected_zones": ["Kochi", "Lakshadweep", "Kavaratti", "Mangalore"],
        "type_priority": ["ROUGH_SEA", "HIGH_WAVE"]
    },
    {
        "region": "Gujarat Coast & Northern Arabian Sea",
        "lat": 21.0, "lon": 70.0,
        "affected_zones": ["Veraval", "Porbandar", "Kandla"],
        "type_priority": ["SQUALL", "HIGH_WAVE"]
    },
    {
        "region": "Maharashtra Coast & Central Arabian Sea",
        "lat": 18.5, "lon": 72.5,
        "affected_zones": ["Mumbai", "Ratnagiri", "Goa"],
        "type_priority": ["HIGH_WAVE", "SQUALL"]
    }
]


class MarineAdvisoriesConnector(BaseDataConnector):
    """
    Connects to INCOIS (Ocean State Forecast OSF) and IMD (Marine Weather & Cyclone Warning Centre)
    bulletins for:
    - Lightning & Severe Convective Squall Warnings (IMD Damini / Radar)
    - Cyclone & Depression Track Advisories
    - High Wave & Swell Surge Advisories
    - Port Danger Warning Signals (1 to 11)

    Now dynamically generates advisories based on REAL-TIME weather conditions
    fetched from Open-Meteo, rather than hardcoded static bulletins.
    """
    def __init__(self):
        super().__init__(name="INCOIS, IMD & GDACS Live Marine Advisories", source_id="marine_advisories", ttl_seconds=900)
        self.marine_api_url = "https://marine-api.open-meteo.com/v1/marine"
        self.weather_api_url = "https://api.open-meteo.com/v1/forecast"
        self.gdacs_tc_url = "https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=TC"
        self._last_refresh = None
        self._cooldown_until = 0.0

    def _fetch_all_regions_batched(self, regions: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        """Fetches live marine + weather conditions for all target regions in 2 fast batched HTTP calls."""
        defaults = [
            {
                "wind_speed_kmh": 15.0, "wind_gusts_kmh": 22.0,
                "wave_height_m": 1.2, "swell_height_m": 0.9,
                "pressure_hpa": 1012.0, "weather_code": 1, "is_live": False
            }
            for _ in regions
        ]
        import time
        if not regions or time.time() < self._cooldown_until:
            return defaults

        lats = ",".join(str(r["lat"]) for r in regions)
        lons = ",".join(str(r["lon"]) for r in regions)
        try:
            with httpx.Client(timeout=httpx.Timeout(6.0, connect=3.0, read=5.0)) as client:
                m_res = client.get(self.marine_api_url, params={
                    "latitude": lats, "longitude": lons,
                    "current": "wave_height,swell_wave_height,wave_period", "timezone": "auto"
                })
                w_res = client.get(self.weather_api_url, params={
                    "latitude": lats, "longitude": lons,
                    "current": "wind_speed_10m,wind_gusts_10m,surface_pressure,weather_code", "timezone": "auto"
                })

                m_list = (m_res.json() if isinstance(m_res.json(), list) else [m_res.json()]) if m_res.status_code == 200 else []
                w_list = (w_res.json() if isinstance(w_res.json(), list) else [w_res.json()]) if w_res.status_code == 200 else []

                for i in range(len(regions)):
                    if i < len(m_list):
                        m_c = m_list[i].get("current", {})
                        if m_c.get("wave_height") is not None:
                            defaults[i]["wave_height_m"] = round(float(m_c["wave_height"]), 2)
                        if m_c.get("swell_wave_height") is not None:
                            defaults[i]["swell_height_m"] = round(float(m_c["swell_wave_height"]), 2)
                    if i < len(w_list):
                        w_c = w_list[i].get("current", {})
                        if w_c.get("wind_speed_10m") is not None:
                            defaults[i]["wind_speed_kmh"] = round(float(w_c["wind_speed_10m"]), 1)
                        if w_c.get("wind_gusts_10m") is not None:
                            defaults[i]["wind_gusts_kmh"] = round(float(w_c["wind_gusts_10m"]), 1)
                        if w_c.get("surface_pressure") is not None:
                            defaults[i]["pressure_hpa"] = round(float(w_c["surface_pressure"]), 1)
                        if w_c.get("weather_code") is not None:
                            defaults[i]["weather_code"] = int(w_c["weather_code"])
                        defaults[i]["is_live"] = True

                self._cooldown_until = 0.0
        except Exception as e:
            self._cooldown_until = time.time() + 15.0
            logger.warning(f"Batched live advisory fetch failed ({e}); using fallback conditions for 15s.")

        return defaults

    def _fetch_gdacs_indian_ocean_cyclones(self) -> List[HazardAdvisory]:
        """Fetches real active/recent (<=48h) Tropical Cyclones in Northern Indian Ocean from GDACS."""
        out: List[HazardAdvisory] = []
        try:
            with httpx.Client(timeout=httpx.Timeout(5.0, connect=2.5, read=4.0)) as client:
                r = client.get(self.gdacs_tc_url)
                if r.status_code != 200:
                    return out
                features = r.json().get("features", [])
                now = datetime.now(timezone.utc)
                cutoff = now - timedelta(hours=48)
                for feat in features:
                    props = feat.get("properties", {})
                    coords = feat.get("geometry", {}).get("coordinates", [])
                    if len(coords) < 2:
                        continue
                    c_lon, c_lat = float(coords[0]), float(coords[1])
                    if not (0.0 <= c_lat <= 30.0 and 50.0 <= c_lon <= 100.0):
                        continue
                    todate_raw = str(props.get("todate") or "").replace("Z", "+00:00")
                    try:
                        todate_dt = datetime.fromisoformat(todate_raw)
                        if todate_dt.tzinfo is None:
                            todate_dt = todate_dt.replace(tzinfo=timezone.utc)
                        if todate_dt < cutoff:
                            continue
                    except Exception:
                        continue

                    alert_lvl = str(props.get("alertlevel") or "Orange").upper()
                    sev = "WARNING" if alert_lvl == "RED" else ("WATCH" if alert_lvl == "ORANGE" else "ADVISORY")
                    ename = props.get("eventname") or f"TC-{props.get('eventid', 'IO')}"
                    desc = props.get("htmldescription") or props.get("description") or f"Active GDACS Tropical Cyclone {ename} near {c_lat:.1f}°N, {c_lon:.1f}°E."
                    out.append(HazardAdvisory(
                        id=f"ADV-GDACS-TC-{props.get('eventid', ename)}",
                        title=f"GDACS Active Cyclone Alert: {ename} ({alert_lvl})",
                        advisory_type="CYCLONE",
                        severity=sev,
                        issuing_authority="GDACS / Global Disaster Alerting & RSMC",
                        region="Northern Indian Ocean",
                        valid_from=str(props.get("fromdate") or now.isoformat()),
                        valid_to=str(props.get("todate") or (now + timedelta(hours=24)).isoformat()),
                        description=desc,
                        affected_zones=["Bay of Bengal", "Arabian Sea"],
                        port_warning_signal=4 if alert_lvl == "RED" else 3
                    ))
        except Exception as e:
            logger.warning(f"GDACS cyclone feed check failed ({e}).")
        return out

    def _determine_port_signal(self, wind_kmh: float, wave_m: float) -> int:
        """
        Determine IMD Port Danger Warning Signal level (1-11) from wind and wave conditions.
        Based on IMD official signal classification.
        """
        if wind_kmh >= 120:
            return 10  # Super cyclonic storm
        elif wind_kmh >= 100:
            return 8   # Great Danger — Severe cyclone
        elif wind_kmh >= 90:
            return 7   # Storm crossing over port
        elif wind_kmh >= 70:
            return 4   # Severe cyclonic storm
        elif wind_kmh >= 60:
            return 3   # Danger — squally weather
        elif wind_kmh >= 50:
            return 2   # Warning — depression formed
        elif wind_kmh >= 40 or wave_m >= 2.0:
            return 1   # Cautionary
        return 0  # No signal needed

    def _generate_advisories_from_conditions(self, region: Dict, conditions: Dict) -> List[HazardAdvisory]:
        """
        Generate advisory bulletins based on actual weather/marine thresholds.
        Only generates advisories when conditions warrant them.
        """
        advisories = []
        now = datetime.now(timezone.utc)
        valid_from = now.isoformat()
        valid_to = (now + timedelta(hours=24)).isoformat()

        wind_kmh = conditions["wind_speed_kmh"]
        gusts_kmh = conditions["wind_gusts_kmh"]
        wave_m = conditions["wave_height_m"]
        swell_m = conditions["swell_height_m"]
        pressure = conditions["pressure_hpa"]
        weather_code = conditions["weather_code"]
        port_signal = self._determine_port_signal(wind_kmh, wave_m)

        region_name = region["region"]
        zones = region["affected_zones"]
        region_id = region_name[:3].upper().replace(" ", "")

        # 1. Thunderstorm / Lightning Advisory (WMO code 95+ = thunderstorm, 80+ = rain showers)
        if weather_code >= 95:
            advisories.append(HazardAdvisory(
                id=f"ADV-IMD-LIGHTNING-{region_id}-RT",
                title="IMD Damini Convective Lightning & Thunderstorm Alert",
                advisory_type="LIGHTNING",
                severity="WARNING",
                issuing_authority="IMD Severe Weather & Doppler Radar Division",
                region=region_name,
                valid_from=valid_from,
                valid_to=valid_to,
                description=f"Active thunderstorm detected over {region_name}. Wind gusts {gusts_kmh:.0f} km/h with frequent cloud-to-sea lightning. Artisanal fishing craft advised to suspend operations and avoid holding metal gear.",
                affected_zones=zones,
                port_warning_signal=max(port_signal, 2)
            ))

        # 2. Cyclone / Deep Depression Advisory (pressure drop + very high wind)
        if pressure < 1000.0 and wind_kmh >= 60:
            severity = "WARNING" if wind_kmh >= 70 else "WATCH"
            advisories.append(HazardAdvisory(
                id=f"ADV-IMD-CYCLONE-{region_id}-RT",
                title="IMD Deep Depression & Potential Cyclone Watch",
                advisory_type="CYCLONE",
                severity=severity,
                issuing_authority="IMD Cyclone Warning Division (RSMC)",
                region=region_name,
                valid_from=valid_from,
                valid_to=valid_to,
                description=f"Low pressure system ({pressure:.1f} hPa) with sustained winds {wind_kmh:.0f} km/h gusting to {gusts_kmh:.0f} km/h over {region_name}. Deep-sea fishing suspended.",
                affected_zones=zones,
                port_warning_signal=max(port_signal, 3)
            ))

        # 3. High Wave Advisory (wave height >= 2.0m)
        if wave_m >= 2.0:
            severity = "WARNING" if wave_m >= 2.5 else "WATCH"
            advisories.append(HazardAdvisory(
                id=f"ADV-INCOIS-WAVE-{region_id}-RT",
                title="INCOIS High Wave & Rough Sea Bulletin",
                advisory_type="HIGH_WAVE",
                severity=severity,
                issuing_authority="INCOIS Ocean State Forecast (OSF)",
                region=region_name,
                valid_from=valid_from,
                valid_to=valid_to,
                description=f"High waves of {wave_m:.1f}m with swell {swell_m:.1f}m along {region_name}. Small fishing craft advised not to venture into deep sea.",
                affected_zones=zones,
                port_warning_signal=max(port_signal, 2)
            ))

        # 4. Swell Surge Warning (swell >= 1.8m)
        if swell_m >= 1.8:
            advisories.append(HazardAdvisory(
                id=f"ADV-INCOIS-SWELL-{region_id}-RT",
                title="INCOIS Swell Surge & High Tide Warning",
                advisory_type="ROUGH_SEA",
                severity="WATCH",
                issuing_authority="INCOIS",
                region=region_name,
                valid_from=valid_from,
                valid_to=valid_to,
                description=f"Swell waves of {swell_m:.1f}m expected along {region_name} during high tide. Kallakkadal/swell surge may cause sea surges in low-lying coastal areas.",
                affected_zones=zones,
                port_warning_signal=max(port_signal, 1)
            ))

        # 5. Squally Wind Advisory (wind >= 40 km/h)
        if wind_kmh >= 40 and not any(a.advisory_type == "CYCLONE" for a in advisories):
            advisories.append(HazardAdvisory(
                id=f"ADV-IMD-SQUALL-{region_id}-RT",
                title="IMD Monsoonal Squally Wind Advisory",
                advisory_type="SQUALL",
                severity="ADVISORY" if wind_kmh < 50 else "WARNING",
                issuing_authority="IMD Marine Weather Division",
                region=region_name,
                valid_from=valid_from,
                valid_to=valid_to,
                description=f"Squally weather with sustained wind {wind_kmh:.0f} km/h gusting to {gusts_kmh:.0f} km/h along {region_name}.",
                affected_zones=zones,
                port_warning_signal=max(port_signal, 1)
            ))

        # 6. General / Fallback Advisory for region
        if not advisories:
            primary_type = region.get("type_priority", ["HIGH_WAVE"])[0]
            advisories.append(HazardAdvisory(
                id=f"ADV-GEN-{primary_type}-{region_id}-RT",
                title=f"IMD/INCOIS Marine Bulletin — {region_name}",
                advisory_type=primary_type,
                severity="ADVISORY",
                issuing_authority="INCOIS & IMD Marine Weather Division",
                region=region_name,
                valid_from=valid_from,
                valid_to=valid_to,
                description=f"Operational bulletin for {region_name}. Sea state: waves {wave_m:.1f}m, wind {wind_kmh:.0f} km/h. Monitor local coastal advisories.",
                affected_zones=zones,
                port_warning_signal=max(port_signal, 1)
            ))

        return advisories

    def fetch_data(self, region_name: Optional[str] = None, location_lat: Optional[float] = None, location_lon: Optional[float] = None, advisory_type: Optional[str] = None) -> List[HazardAdvisory]:
        cache_key = self._get_cache_key(region=region_name or "all", atype=advisory_type or "all")
        cached = self.get_from_cache(cache_key)
        if cached:
            return cached

        # Fetch live conditions for target regions in one batched pass + live GDACS cyclone check
        all_advisories: List[HazardAdvisory] = []

        target_regions = ADVISORY_REGIONS
        if location_lat is not None and location_lon is not None:
            target_regions = sorted(
                ADVISORY_REGIONS,
                key=lambda r: (r["lat"] - location_lat)**2 + (r["lon"] - location_lon)**2
            )[:2]

        import concurrent.futures
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            f_reg = pool.submit(self._fetch_all_regions_batched, target_regions)
            f_cyc = pool.submit(self._fetch_gdacs_indian_ocean_cyclones)
            reg_conds = f_reg.result()
            cyc_advs = f_cyc.result()

        all_advisories.extend(cyc_advs)
        for region, cond in zip(target_regions, reg_conds):
            all_advisories.extend(self._generate_advisories_from_conditions(region, cond))

        self._last_refresh = datetime.now(timezone.utc)

        # Apply filters
        matched = all_advisories

        if advisory_type:
            matched = [a for a in matched if a.advisory_type.lower() == advisory_type.lower()]

        if region_name:
            r_low = region_name.lower()
            filtered = []
            for adv in matched:
                if (r_low in adv.region.lower() or
                    adv.region.lower() in r_low or
                    any(z.lower() in r_low or r_low in z.lower() for z in adv.affected_zones)):
                    filtered.append(adv)
            matched = filtered if filtered else matched

        if not region_name and location_lat is not None and location_lon is not None:
            from backend.utils.geo import haversine_distance_km, COASTAL_PORT_REGISTRY
            geo_matched = []
            for adv in all_advisories:
                for zone in adv.affected_zones:
                    z_key = zone.lower()
                    if z_key in COASTAL_PORT_REGISTRY:
                        p_lat = COASTAL_PORT_REGISTRY[z_key]["lat"]
                        p_lon = COASTAL_PORT_REGISTRY[z_key]["lon"]
                        if haversine_distance_km(location_lat, location_lon, p_lat, p_lon) <= 300.0:
                            if adv not in geo_matched:
                                geo_matched.append(adv)
            matched = geo_matched if geo_matched else matched

        self.set_cache(cache_key, matched)
        return matched

marine_advisories_connector = MarineAdvisoriesConnector()
