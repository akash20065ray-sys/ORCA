import hashlib
import json
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple


# Convert regional Indic / Arabic numerals to ASCII digits for multilingual numeric verification
_UNICODE_DIGIT_RANGES = [
    (0x0966, 0x096F),  # Devanagari (Hindi, Marathi)
    (0x09E6, 0x09EF),  # Bengali
    (0x0AE6, 0x0AEF),  # Gujarati
    (0x0B66, 0x0B6F),  # Odia
    (0x0BE6, 0x0BEF),  # Tamil
    (0x0C66, 0x0C6F),  # Telugu
    (0x0CE6, 0x0CEF),  # Kannada
    (0x0D66, 0x0D6F),  # Malayalam
    (0x0660, 0x0669),  # Arabic-Indic
    (0x06F0, 0x06F9),  # Extended Arabic-Indic (Urdu)
]

_DIGIT_TRANS = {}
for _start, _end in _UNICODE_DIGIT_RANGES:
    for _idx, _cp in enumerate(range(_start, _end + 1)):
        _DIGIT_TRANS[_cp] = str(_idx)


def normalize_numerals(text: str) -> str:
    """Normalizes Indic/regional digits to ASCII digits without modifying prose."""
    return (text or "").translate(_DIGIT_TRANS)


class GroundingVerifier:
    """
    Deterministic post-LLM numeric & safety-constraint verification gate.
    Extracts quantitative claims (with marine units) and safety polarity from
    synthesized LLM responses and verifies them against immutable engine outputs.
    """

    @staticmethod
    def _collect_reference_metrics(evidence: Dict[str, Any]) -> Dict[str, List[float]]:
        """Extracts ground-truth numeric values grouped by physical unit category."""
        refs: Dict[str, List[float]] = {
            "length_m": [],
            "wind_kts": [],
            "temp_c": [],
            "chl": [],
            "pressure": [],
            "distance": [],
            "duration_hr": [],
            "score": [],
            "fuel_l": [],
        }

        def add(cat: str, val: Any) -> None:
            try:
                if val is not None and isinstance(val, (int, float)) and not isinstance(val, bool):
                    refs[cat].append(float(val))
            except Exception:
                pass

        curr = evidence.get("current_weather") or {}
        add("length_m", curr.get("wave_height_m"))
        add("length_m", curr.get("swell_wave_height_m"))
        add("wind_kts", curr.get("wind_speed_kts"))
        add("wind_kts", curr.get("wind_gusts_kts"))
        add("temp_c", curr.get("temperature_c"))
        add("pressure", curr.get("surface_pressure_hpa"))

        tide = evidence.get("tide_info") or {}
        add("length_m", tide.get("current_tide_height_m"))
        add("length_m", tide.get("tidal_range_m"))

        ocean = evidence.get("ocean_telemetry") or {}
        add("temp_c", ocean.get("sst_celsius"))
        add("chl", ocean.get("chlorophyll_mg_m3"))

        risk = evidence.get("risk_assessment") or {}
        add("score", risk.get("risk_score"))
        add("score", risk.get("safety_score"))
        if risk.get("risk_score") is not None and risk.get("safety_score") is None:
            add("score", max(0.0, min(100.0, 100.0 - float(risk["risk_score"]))))

        for r in evidence.get("routes_summary") or []:
            add("distance", r.get("distance_nm"))
            add("distance", r.get("total_distance_nm"))
            add("distance", r.get("total_distance_km"))
            add("duration_hr", r.get("duration_hours"))
            add("duration_hr", r.get("estimated_duration_hours"))
            add("score", r.get("safety_score"))
            add("fuel_l", r.get("fuel_liters"))
            add("fuel_l", r.get("fuel_estimate_liters"))
            add("fuel_l", r.get("fuel_saved_liters"))

        for p in evidence.get("pfz_summary") or []:
            add("distance", p.get("distance_km"))
            add("distance", p.get("distance_nm"))
            add("temp_c", p.get("sst_celsius"))
            add("chl", p.get("chlorophyll_mg_m3"))
            add("length_m", p.get("wave_height_m"))
            add("wind_kts", p.get("wind_speed_kts"))
            add("fuel_l", p.get("fuel_estimate_liters"))

        return refs

    @staticmethod
    def _extract_unit_claims(text: str) -> List[Tuple[str, float, str]]:
        """Finds numeric values paired with recognizable marine units."""
        norm = normalize_numerals(text)
        patterns = [
            ("length_m", r"(\d+(?:\.\d+)?)\s*(?:m\b|meters?\b|metres?\b|मी\b|मीटर\b)", "m"),
            ("wind_kts", r"(\d+(?:\.\d+)?)\s*(?:kts?\b|knots?\b|नॉट्स\b)", "kts"),
            ("temp_c", r"(\d+(?:\.\d+)?)\s*(?:°\s*C\b|deg\s*C\b|celsius\b)", "°C"),
            ("chl", r"(\d+(?:\.\d+)?)\s*(?:mg/m[³3]|mg\s*per\s*m3)", "mg/m³"),
            ("pressure", r"(\d+(?:\.\d+)?)\s*(?:hPa\b|mb\b)", "hPa"),
            ("distance", r"(\d+(?:\.\d+)?)\s*(?:NM\b|nautical miles?\b|km\b|kilometers?\b)", "dist"),
            ("duration_hr", r"(\d+(?:\.\d+)?)\s*(?:hrs?\b|hours?\b)", "hrs"),
            ("score", r"(\d+(?:\.\d+)?)\s*/\s*100\b", "/100"),
            ("fuel_l", r"(\d+(?:\.\d+)?)\s*(?:L\b|liters?\b|litres?\b)", "L"),
        ]
        extracted: List[Tuple[str, float, str]] = []
        for cat, pat, unit_label in patterns:
            for m in re.finditer(pat, norm, flags=re.IGNORECASE):
                try:
                    val = float(m.group(1))
                    # Ignore typical 0/100 scale denominator or timestamps
                    extracted.append((cat, val, f"{m.group(1)} {unit_label}"))
                except ValueError:
                    continue
        return extracted

    @classmethod
    def verify_and_ground(
        cls,
        response_text: str,
        evidence: Dict[str, Any],
        enforce_correction: bool = True,
    ) -> Dict[str, Any]:
        """
        Audits synthesized response against ground-truth engine telemetry.
        Returns audit metadata plus verified (and if needed, corrected) text.
        """
        refs = cls._collect_reference_metrics(evidence)
        claims = cls._extract_unit_claims(response_text)

        tolerances = {
            "length_m": 0.35,
            "wind_kts": 2.0,
            "temp_c": 0.6,
            "chl": 0.25,
            "pressure": 2.5,
            "distance": 3.0,
            "duration_hr": 0.8,
            "score": 2.0,
            "fuel_l": 12.0,
        }

        discrepancies: List[Dict[str, Any]] = []
        matched = 0
        checked = 0

        for cat, val, raw_span in claims:
            ref_vals = refs.get(cat) or []
            if not ref_vals:
                # Category wasn't populated in telemetry; skip strict numeric mismatch
                continue
            checked += 1
            tol = tolerances.get(cat, 1.0)
            nearest = min(ref_vals, key=lambda x: abs(x - val))
            if abs(nearest - val) <= tol:
                matched += 1
            else:
                discrepancies.append({
                    "category": cat,
                    "claimed": raw_span,
                    "claimed_value": val,
                    "nearest_verified": round(nearest, 3),
                    "delta": round(val - nearest, 3),
                })

        # Safety polarity consistency audit
        risk = evidence.get("risk_assessment") or {}
        is_safe = risk.get("is_safe_to_sail")
        polarity_ok = True
        norm_low = (response_text or "").lower()
        if is_safe is False:
            # Unsafe conditions must NOT be summarized as unconditionally safe
            claims_safe = bool(re.search(r"\bsafe to sail\b|\bfavourable for all\b|\ball clear to depart\b", norm_low))
            mentions_danger = bool(re.search(r"\bnot safe\b|\bunsafe\b|\bdo not\b|\bavoid\b|\bprohibit\b|\bwarning\b|\bhigh risk\b|\bcritical\b|\bdanger\b", norm_low))
            if claims_safe and not mentions_danger:
                polarity_ok = False
                discrepancies.append({
                    "category": "safety_polarity",
                    "claimed": "Safe to sail claim despite UNSAFE risk engine verdict",
                    "nearest_verified": risk.get("overall_risk", "HIGH/CRITICAL"),
                })

        total_checks = checked + (1 if not polarity_ok else 0)
        if total_checks == 0:
            score_pct = 100.0
        else:
            valid_count = matched + (1 if polarity_ok else 0) if not polarity_ok else matched
            score_pct = round((valid_count / total_checks) * 100.0, 1)

        corrected_text = response_text
        auto_corrected = False
        if enforce_correction and discrepancies:
            auto_corrected = True
            corr_lines = ["\n\n---\n**Verified Telemetry Grounding Correction (Deterministic Audit):**"]
            if not polarity_ok:
                corr_lines.append(
                    f"- **Safety Override:** Official deterministic verdict is **`{risk.get('overall_risk', 'UNSAFE')}`** "
                    f"(Safety Score `{risk.get('safety_score', max(0, 100 - int(risk.get('risk_score', 60))))}/100`). Do not depart without verifying harbor authority clearance."
                )
            curr = evidence.get("current_weather") or {}
            ocean = evidence.get("ocean_telemetry") or {}
            facts = []
            if curr.get("wave_height_m") is not None:
                facts.append(f"Waves: `{curr['wave_height_m']} m`")
            if curr.get("wind_speed_kts") is not None:
                facts.append(f"Wind: `{curr['wind_speed_kts']} kts`")
            if ocean.get("sst_celsius") is not None:
                facts.append(f"SST: `{ocean['sst_celsius']} °C`")
            if ocean.get("chlorophyll_mg_m3") is not None:
                facts.append(f"Chl-a: `{ocean['chlorophyll_mg_m3']} mg/m³`")
            if facts:
                corr_lines.append("- **Measured Station Telemetry:** " + " · ".join(facts))
            for d in discrepancies[:4]:
                if d["category"] != "safety_polarity":
                    corr_lines.append(
                        f"- Corrected `{d['claimed']}` → verified engine value `{d['nearest_verified']}`."
                    )
            corrected_text = (response_text or "") + "\n".join(corr_lines)

        payload_for_hash = json.dumps(
            {
                "response": corrected_text,
                "refs": refs,
                "is_safe_to_sail": is_safe,
            },
            sort_keys=True,
            default=str,
        )
        audit_hash = hashlib.sha256(payload_for_hash.encode("utf-8")).hexdigest()[:16]

        return {
            "verified": len(discrepancies) == 0,
            "grounding_score_pct": score_pct,
            "claims_checked": checked,
            "claims_matched": matched,
            "safety_polarity_consistent": polarity_ok,
            "discrepancies": discrepancies,
            "auto_corrected": auto_corrected,
            "audit_hash": audit_hash,
            "checked_at": datetime.now(timezone.utc).isoformat(),
            "verified_text": corrected_text,
        }


grounding_verifier = GroundingVerifier()
