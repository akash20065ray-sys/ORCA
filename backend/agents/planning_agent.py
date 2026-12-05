import time
from typing import Dict, Any, List, Optional
from backend.utils.logger import logger
from backend.utils.llm_client import llm_client
from backend.utils.geo import resolve_location_name, COASTAL_PORT_REGISTRY, find_nearest_port
from backend.config import settings

class PlanningAgent:
    """
    Agent 1: Planning Agent
    The Planning Agent uses an LLM to understand the user's request, decompose the task and coordinate the required specialized agents.
    The LLM never fabricates marine measurements, coordinates, or hazard values.
    """
    def __init__(self):
        self.name = "planning_agent"
        self.title = "Planning & Task Decomposition Agent"

    def plan(
        self,
        user_query: str,
        user_location: Optional[Dict[str, float]] = None,
        location_name: Optional[str] = None,
        chat_history: Optional[List[Dict[str, Any]]] = None
    ) -> Dict[str, Any]:
        start_time = time.time()
        logger.info(f"[{self.title}] Analyzing query: '{user_query}' | Context Location: {location_name} | History turns: {len(chat_history or [])}")

        system_prompt = (
            "You are the Planning Agent in ORCA (Ocean Resource Conservation and Awareness).\n"
            "ORCA contains 8 collaborative agents:\n"
            "1. planning_agent (task decomposition & agent selection)\n"
            "2. marine_data_retrieval_agent (live waves, weather, SST, chlorophyll, tides, buoys)\n"
            "3. ocean_analytics_agent (SST/Chl trends, PFZ fishing hotspots, productivity decline diagnosis)\n"
            "4. weather_intelligence_agent (wind vectors, sea state, swell forecasts)\n"
            "5. alert_notification_agent (INCOIS/IMD cyclones, lightning, high-wave & port warnings)\n"
            "6. risk_assessment_agent (deterministic safety score & sailing clearance)\n"
            "7. geospatial_analysis_agent (IMBL/MPA geofencing & obstacle-avoiding sea routes)\n"
            "8. response_synthesis_agent (grounded natural-language synthesis)\n\n"
            "ALLOWED INTENTS (pick the single best match):\n"
            "- greeting: hello/hi/who are you\n"
            "- out_of_domain: completely non-marine topic (sports, cooking, movies, general trivia)\n"
            "- project_knowledge: questions about ORCA system, architecture, agents\n"
            "- marine_knowledge: oceanography, marine biology, waves/tides theory, seamanship, COLREGS, port signals, general ocean science\n"
            "- port_inquiry: show/locate a port or harbor conditions\n"
            "- sea_safety_assessment: is it safe to sail/fish at a place/time\n"
            "- ocean_condition_telemetry: current weather, wave height, wind, tide, SST telemetry at a location\n"
            "- wave_explanation: why waves/sea are rough at a location\n"
            "- marine_forecast: tomorrow / multi-hour forecast at a location\n"
            "- potential_fishing_zone: PFZ, fishing zones, tuna/mackerel/sardine hotspots\n"
            "- chlorophyll_sst_correlation: chlorophyll concentration, SST fronts, ISRO OCM-3 observations\n"
            "- marine_routing: sea route / passage / distance / travel time between two ports or points\n"
            "- geofencing_and_restricted_zones: IMBL, MPA, restricted zones, Palk Strait borders\n"
            "- productivity_decline_analysis: why fish catch/productivity declined\n"
            "- general_marine_query: any other marine/coastal operational query\n\n"
            "CRITICAL RULES:\n"
            "- Never invent weather, wave, or risk measurements.\n"
            "- Set `needs_live_data` (bool): set `false` whenever the user is asking a conceptual, advisory, explanatory, seamanship, fish-species, safety-gear, conversational follow-up/thank-you, or ORCA help question that does NOT require live real-time weather/wave/PFZ/route APIs! Set `true` ONLY when real-time telemetry, sea forecasts, live hazards, active fishing zones, or vessel routes are requested.\n"
            "- If `needs_live_data` is `false`, pick `marine_knowledge`, `project_knowledge`, `greeting`, or `out_of_domain`, set `selected_agents`: [\"planning_agent\", \"response_synthesis_agent\"], and set `should_pan`: false, `windy_mode`: null, `enable_layers`: [].\n"
            "- If the user asks about a specific geographic sea, island, strait, bay, or port (anywhere in the world or Indian Ocean, e.g., Lakshadweep, Andaman, Maldives, Palk Strait, Gulf of Mannar, Arabian Sea, Bay of Bengal, Mumbai, Kochi, Chennai, etc.), provide its accurate approximate latitude & longitude in `coordinates`.\n"
            "- For `marine_routing`, extract `route_endpoints`: {\"origin\": {\"name\": str, \"lat\": float, \"lon\": float}, \"destination\": {\"name\": str, \"lat\": float, \"lon\": float}}.\n"
            "- Set `map_control`: {\"should_pan\": bool, \"zoom\": int (5-12), \"windy_mode\": \"waves\"|\"wind\"|\"currents\"|\"none\"|null, \"enable_layers\": list from [\"pfz\",\"routes\",\"buoys\",\"cyclone\",\"ais\",\"lighthouses\",\"tss\",\"bathymetry\",\"trenches\",\"ports\",\"mpa\",\"restricted\"]}. For non-operational questions (`greeting`, `out_of_domain`, `project_knowledge`, or general conceptual `marine_knowledge`), ALWAYS set `should_pan`: false, `windy_mode`: null, `enable_layers`: [] unless the user explicitly asks to show a place or layer on the map.\n"
            "- Identify the language of the Current Query ONLY in `detected_language`: {\"code\": \"<code from en,hi,mr,kok,ta,te,kn,ml,gu,bn,as,or,pa,ur,sa,ne,bho,mai,raj,doi,tcy,ks,sd,mni,sat,hinglish>\", \"name\": \"<Full Language Name>\"}. CRITICAL: Detect strictly from the script/words of Current Query ONLY — NEVER inherit the language of Previous Conversation Context or chat history. If Current Query is written in English (even a short follow-up like 'safe?', 'tomorrow?', 'what about waves?'), `detected_language` MUST be {\"code\": \"en\", \"name\": \"English\"}.\n"
            "Return JSON ONLY with keys: intent, needs_live_data, target_location, coordinates {latitude, longitude}, timeframe, selected_agents, requires_routing, route_endpoints, requires_pfz, requires_risk_assessment, map_control, detected_language, reasoning_summary."
        )

        history_summary = ""
        if chat_history:
            history_summary = "\n".join([f"- {m.get('role', 'user')}: {str(m.get('content', ''))[:300]}" for m in chat_history[-4:]])

        user_prompt = (
            f"Previous Conversation Context:\n{history_summary or 'None'}\n\n"
            f"Current Query: {user_query}\n"
            f"Active Location Name: {location_name or 'None'}\n"
            f"Clicked Map / GPS Coordinates: {user_location or 'None'}"
        )

        # 1. Fast Deterministic Pre-Router (< 5 ms) for clear queries so we avoid redundant 2s planner LLM round-trips
        import re
        from backend.services.language_service import language_service
        q_low = user_query.lower().strip()
        q_words = set(re.findall(r'\b\w+\b', q_low))
        pure_greetings = {"hi", "hello", "hey", "namaste", "namastey", "vanakkam", "vanakam", "namaskaram", "namaskar", "khemcho", "nomoshkar", "pranam", "greetings"}
        is_short_followup = bool(chat_history and len(q_low.split()) <= 6)

        local_plan = llm_client._local_heuristic_json(system_prompt, user_query)
        local_intent = local_plan.get("intent", "general_marine_query")
        resolved_direct = resolve_location_name(user_query)

        # Normalize fallback if Indic words missed direct English regex
        if local_intent == "general_marine_query" and not is_short_followup:
            norm_q, _ = language_service.translate_inbound_query(user_query)
            if norm_q != user_query:
                norm_plan = llm_client._local_heuristic_json(system_prompt, norm_q)
                if norm_plan.get("intent") != "general_marine_query":
                    local_plan = norm_plan
                    local_intent = local_plan.get("intent", "general_marine_query")

        # Determine if heuristic plan is already unambiguous and high-confidence
        is_clear_fast_plan = (
            (len(q_words) <= 3 and bool(q_words.intersection(pure_greetings)))
            or local_intent in ("greeting", "project_knowledge")
            or (local_intent in ("out_of_domain", "marine_knowledge") and not is_short_followup)
            or (local_intent == "marine_routing" and isinstance(local_plan.get("route_endpoints"), dict) and local_plan["route_endpoints"].get("origin") and local_plan["route_endpoints"].get("destination"))
            or (
                local_intent in ("potential_fishing_zone", "ocean_condition_telemetry", "sea_safety_assessment", "marine_forecast", "geofencing_and_restricted_zones", "lightning_and_cyclone_alerts", "tide_and_sea_conditions")
                and resolved_direct is not None
                and not is_short_followup
                and len(q_low.split()) <= 18
            )
        )

        if is_clear_fast_plan:
            parsed_plan = local_plan
            det_code, det_name = llm_client.detect_language(user_query)
            parsed_plan.setdefault("detected_language", {"code": det_code, "name": det_name})
        elif llm_client.is_available():
            # Cloud LLM Planning ONLY when query is ambiguous, conversational follow-up, or complex multi-part
            parsed_plan = llm_client.generate_json(system_prompt, user_prompt, chat_history=chat_history)
            if not isinstance(parsed_plan, dict) or not parsed_plan.get("intent"):
                parsed_plan = local_plan
        else:
            parsed_plan = local_plan

        # Ensure required keys exist cleanly and target ONLY agents actually needed for the question
        intent = parsed_plan.get("intent", "general_marine_query")
        non_live_intents = {"greeting", "out_of_domain", "marine_knowledge", "project_knowledge"}
        if intent in non_live_intents:
            parsed_plan["needs_live_data"] = False
        elif intent == "general_marine_query" and parsed_plan.get("needs_live_data") is None:
            parsed_plan["needs_live_data"] = bool(resolved_direct is not None or user_location)
        else:
            parsed_plan.setdefault("needs_live_data", True)

        needs_live = bool(parsed_plan.get("needs_live_data", True))

        if not needs_live:
            parsed_plan["selected_agents"] = ["planning_agent", "response_synthesis_agent"]
            parsed_plan["requires_routing"] = False
            parsed_plan["requires_pfz"] = False
            parsed_plan["requires_risk_assessment"] = False
        else:
            parsed_plan.setdefault("selected_agents", ["marine_data_retrieval_agent", "weather_intelligence_agent", "response_synthesis_agent"])
            if not isinstance(parsed_plan["selected_agents"], list):
                parsed_plan["selected_agents"] = ["marine_data_retrieval_agent", "response_synthesis_agent"]

            if intent in ("sea_safety_assessment", "port_inquiry"):
                for ag in ["marine_data_retrieval_agent", "weather_intelligence_agent", "alert_notification_agent", "risk_assessment_agent", "geospatial_analysis_agent"]:
                    if ag not in parsed_plan["selected_agents"]:
                        parsed_plan["selected_agents"].append(ag)
                parsed_plan["requires_risk_assessment"] = True

            if parsed_plan.get("requires_pfz") or intent in ("potential_fishing_zone", "chlorophyll_sst_correlation", "productivity_decline_analysis"):
                parsed_plan["selected_agents"] = [
                    "marine_data_retrieval_agent",
                    "ocean_analytics_agent",
                    "weather_intelligence_agent",
                    "response_synthesis_agent",
                ]

            if parsed_plan.get("requires_routing") or intent == "marine_routing":
                parsed_plan["selected_agents"] = [
                    "marine_data_retrieval_agent",
                    "geospatial_analysis_agent",
                    "alert_notification_agent",
                    "response_synthesis_agent",
                ]

            if intent in ("geofencing_and_restricted_zones", "lightning_and_cyclone_alerts"):
                for ag in ["marine_data_retrieval_agent", "alert_notification_agent", "geospatial_analysis_agent", "weather_intelligence_agent", "risk_assessment_agent"]:
                    if ag not in parsed_plan["selected_agents"]:
                        parsed_plan["selected_agents"].append(ag)
                parsed_plan["requires_risk_assessment"] = True

            if intent in ("ocean_condition_telemetry", "marine_forecast", "tide_and_sea_conditions"):
                for ag in ["marine_data_retrieval_agent", "weather_intelligence_agent"]:
                    if ag not in parsed_plan["selected_agents"]:
                        parsed_plan["selected_agents"].append(ag)
                parsed_plan.setdefault("requires_risk_assessment", intent == "marine_forecast")

            if intent == "general_marine_query":
                for ag in ["marine_data_retrieval_agent", "weather_intelligence_agent", "alert_notification_agent"]:
                    if ag not in parsed_plan["selected_agents"]:
                        parsed_plan["selected_agents"].append(ag)
                parsed_plan.setdefault("requires_risk_assessment", False)

        # Normalize route_endpoints if Gemini returned flat or partial endpoints
        raw_ep = parsed_plan.get("route_endpoints")
        if parsed_plan.get("requires_routing") or intent == "marine_routing":
            parsed_plan["requires_routing"] = True
            norm_ep = None
            if isinstance(raw_ep, dict) and isinstance(raw_ep.get("origin"), dict) and isinstance(raw_ep.get("destination"), dict):
                o = raw_ep["origin"]
                d = raw_ep["destination"]
                o_res = resolve_location_name(str(o.get("name", "")))
                d_res = resolve_location_name(str(d.get("name", "")))
                o_lat = o_res["lat"] if o_res else o.get("lat") or o.get("latitude")
                o_lon = o_res["lon"] if o_res else o.get("lon") or o.get("longitude")
                d_lat = d_res["lat"] if d_res else d.get("lat") or d.get("latitude")
                d_lon = d_res["lon"] if d_res else d.get("lon") or d.get("longitude")
                if o_lat is not None and o_lon is not None and d_lat is not None and d_lon is not None:
                    norm_ep = {
                        "origin": {"name": o_res["name"] if o_res else o.get("name", "Origin"), "lat": float(o_lat), "lon": float(o_lon)},
                        "destination": {"name": d_res["name"] if d_res else d.get("name", "Destination"), "lat": float(d_lat), "lon": float(d_lon)},
                    }
            if not norm_ep:
                heuristic_backup = llm_client._local_heuristic_json(system_prompt, user_query)
                if heuristic_backup.get("route_endpoints"):
                    norm_ep = heuristic_backup["route_endpoints"]
            parsed_plan["route_endpoints"] = norm_ep

        # 2. Multi-turn Intent & Parameter Reconciliation
        # If user asks a short follow-up (e.g. "What about tomorrow?", "और कल?", "Why?"), inherit context
        if chat_history and len(user_query.strip().split()) <= 7:
            prev_user_msgs = [m.get("content", "") for m in chat_history if m.get("role") == "user"]
            if prev_user_msgs:
                prev_text = prev_user_msgs[-1].lower()
                curr_text = user_query.lower()
                
                # Check for temporal follow-up: "and tomorrow?", "और कल?", "उद्या?", "what about tomorrow?"
                is_followup_time = any(w in curr_text for w in ["tomorrow", "कल", "उद्या", "நாளை", "రేపు", "કાલે", "আগামীকাল", "next", "what about", "how about", "aur kal", "aur ", "and "])
                
                if is_followup_time:
                    parsed_plan["timeframe"] = "tomorrow morning"
                    # If previous was fishing or safety, retain safety assessment for tomorrow
                    if any(w in prev_text for w in ["safe", "safety", "सुरक्षित", "धोका", "பாதுகாப்பு", "സുരക്ഷ", "risk", "sail", "fish", "fishing", "मछली", "मासे", "மீன்பிடி"]):
                        parsed_plan["intent"] = "sea_safety_assessment"
                        parsed_plan["requires_risk_assessment"] = True
                        if any(w in prev_text for w in ["fish", "fishing", "मछली", "मासे", "மீன்பிடி"]):
                            parsed_plan["requires_pfz"] = True
                    # If previous was wave or telemetry, set to marine forecast
                    elif any(w in prev_text for w in ["wave", "waves", "लहर", "लाटा", "அலை", "wind", "weather", "हवा", "वारा", "का"]):
                        parsed_plan["intent"] = "marine_forecast"
                        parsed_plan["requires_risk_assessment"] = True
                        
                # Check for causal "why" follow-up: "why?", "why are waves high?", "का वाढल्या?", "क्यों?"
                elif any(w in curr_text for w in ["why", "क्यों", "का", "ஏன்", "ఎందుకు", "কেন", "કેમ"]):
                    if any(w in prev_text or w in curr_text for w in ["wave", "waves", "लहर", "लाटा", "அலை", "rough", "अशांत", "sea", "समुद्र"]):
                        parsed_plan["intent"] = "wave_explanation"
                        parsed_plan["requires_risk_assessment"] = False
                        if "ocean_analytics_agent" not in parsed_plan.get("selected_agents", []):
                            parsed_plan.setdefault("selected_agents", []).append("ocean_analytics_agent")

        # 3. Multi-turn Coordinate Reconciliation
        intent = parsed_plan.get("intent", "general_marine_query")
        target_name = parsed_plan.get("target_location")
        generic_names = {None, "", "None", "N/A", "Indian Coastal Waters", "ORCA Marine Domain", "ORCA Multi-Agent Architecture", "ORCA Ocean Knowledge Base", "Indian Coastal Ports Network"}

        # 3A. Exact port / coordinate match in current query
        resolved = resolve_location_name(user_query)

        # 3B. Check if Gemini extracted a specific non-generic place mentioned in user_query (e.g., Maldives, Red Sea, Lakshadweep, Andaman)
        if not resolved and target_name not in generic_names:
            llm_coords = parsed_plan.get("coordinates") or {}
            g_lat = llm_coords.get("latitude") or llm_coords.get("lat")
            g_lon = llm_coords.get("longitude") or llm_coords.get("lon")
            # Accept Gemini coordinates if the user didn't just refer to the clicked/session location ("here")
            refers_to_current_spot = any(w in user_query.lower() for w in ["here", "this spot", "this location", "my location", "selected point", "यहाँ", "येथे", "इथे", "இங்கே", "ഇവിടെ"])
            active_loc_same = bool(location_name and target_name and target_name.lower().strip() == location_name.lower().strip())
            if g_lat is not None and g_lon is not None and not refers_to_current_spot and not active_loc_same:
                try:
                    f_lat, f_lon = float(g_lat), float(g_lon)
                    if -90.0 <= f_lat <= 90.0 and -180.0 <= f_lon <= 180.0 and (abs(f_lat - settings.DEFAULT_LAT) > 0.05 or abs(f_lon - settings.DEFAULT_LON) > 0.05):
                        resolved = {
                            "lat": f_lat,
                            "lon": f_lon,
                            "name": target_name
                        }
                except (ValueError, TypeError):
                    pass

        # 3C. Multi-turn / Active Map / GPS Coordinate Handoff
        if not resolved:
            if user_location and "lat" in user_location and "lon" in user_location:
                try:
                    u_lat = float(user_location["lat"])
                    u_lon = float(user_location["lon"])
                    nearest_port, dist_km = find_nearest_port(u_lat, u_lon)
                    if nearest_port and dist_km < 35.0:
                        port_label = f"{nearest_port['name']} Waters ({dist_km:.1f} km)"
                    else:
                        port_label = f"Marine Coordinates ({u_lat:.4f}°N, {u_lon:.4f}°E)"
                    resolved = {
                        "lat": u_lat,
                        "lon": u_lon,
                        "name": location_name if (location_name and location_name not in ["None", "Default", "Active Nautical Position"]) else port_label,
                        "state": nearest_port["state"] if nearest_port else "Coastal EEZ",
                        "region": nearest_port["region"] if nearest_port else "Indian Ocean"
                    }
                except (ValueError, TypeError) as e:
                    logger.warning(f"Error parsing user_location in planning agent: {e}")

            if not resolved and chat_history:
                for msg in reversed(chat_history):
                    meta = msg.get("metadata") or {}
                    meta_coords = meta.get("coordinates") or meta.get("target_coordinates")
                    if meta_coords and isinstance(meta_coords, dict):
                        m_lat = meta_coords.get("latitude") or meta_coords.get("lat")
                        m_lon = meta_coords.get("longitude") or meta_coords.get("lon")
                        if m_lat is not None and m_lon is not None:
                            try:
                                m_lat = float(m_lat)
                                m_lon = float(m_lon)
                                nearest_p, d_km = find_nearest_port(m_lat, m_lon)
                                resolved = {
                                    "lat": m_lat,
                                    "lon": m_lon,
                                    "name": meta.get("target_location") or (nearest_p["name"] if nearest_p and d_km < 35 else f"Waypoint ({m_lat:.3f}°N, {m_lon:.3f}°E)")
                                }
                                break
                            except (ValueError, TypeError):
                                pass

                    txt = msg.get("content", "")
                    if txt:
                        past_resolved = resolve_location_name(txt)
                        if past_resolved:
                            resolved = past_resolved
                            break

            if not resolved and location_name and location_name not in ["None", "Default", "Indian Coastal Waters"]:
                resolved = resolve_location_name(location_name)

        lat = settings.DEFAULT_LAT
        lon = settings.DEFAULT_LON
        
        if resolved:
            lat = resolved["lat"]
            lon = resolved["lon"]
            target_name = resolved["name"]
        elif intent in ["greeting", "out_of_domain"]:
            target_name = target_name or "Indian Coastal Waters"
        elif intent in ["marine_knowledge", "project_knowledge"]:
            target_name = target_name or "ORCA Marine Domain"
        elif intent == "port_inquiry":
            target_name = target_name or "Indian Coastal Ports Network"
        elif not target_name or target_name == "None":
            target_name = location_name or "Cochin Port (Kochi)"

        parsed_plan["coordinates"] = {"latitude": lat, "longitude": lon}
        parsed_plan["target_location"] = target_name

        # Ensure response synthesis agent is always included at the end
        if "response_synthesis_agent" not in parsed_plan.get("selected_agents", []):
            parsed_plan["selected_agents"].append("response_synthesis_agent")

        duration_ms = round((time.time() - start_time) * 1000, 2)
        parsed_plan["planning_duration_ms"] = duration_ms

        return parsed_plan

planning_agent = PlanningAgent()
