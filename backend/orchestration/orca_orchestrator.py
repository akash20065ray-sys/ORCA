import time
import uuid
import concurrent.futures
from typing import Dict, Any, List, Optional
from backend.utils.logger import logger
from backend.database.models import (
    OrchestrationResult,
    AgentTraceStep,
    OceanTelemetrySummary,
    RiskAssessment,
    PFZAdvisory,
    CandidateRoute,
    HazardAdvisory,
    MarineZone,
    SourceCitation,
    FreshnessStatus
)
from backend.database.supabase import supabase_db

# Import the 8 specialized agents
from backend.agents.planning_agent import planning_agent
from backend.agents.marine_data_retrieval_agent import marine_data_retrieval_agent
from backend.agents.ocean_analytics_agent import ocean_analytics_agent
from backend.agents.weather_intelligence_agent import weather_intelligence_agent
from backend.agents.alert_notification_agent import alert_notification_agent
from backend.agents.risk_assessment_agent import risk_assessment_agent
from backend.agents.geospatial_analysis_agent import geospatial_analysis_agent
from backend.agents.response_synthesis_agent import response_synthesis_agent

class ORCAOrchestrator:
    """
    ORCA Master Collaborative Agent Orchestrator.
    Executes the multi-agent pipeline:
    User Query -> Planning Agent -> Specialized Agents -> Data Connectors -> Normalization & Validation -> Risk & Spatial Engines -> Response Synthesis.
    """
    def __init__(self):
        self.agents_map = {
            "planning_agent": planning_agent,
            "marine_data_retrieval_agent": marine_data_retrieval_agent,
            "ocean_analytics_agent": ocean_analytics_agent,
            "weather_intelligence_agent": weather_intelligence_agent,
            "alert_notification_agent": alert_notification_agent,
            "risk_assessment_agent": risk_assessment_agent,
            "geospatial_analysis_agent": geospatial_analysis_agent,
            "response_synthesis_agent": response_synthesis_agent
        }
        self.recent_research_traces: List[Dict[str, Any]] = []

    def _record_research_trace(self, result: OrchestrationResult) -> None:
        self.recent_research_traces.append({
            "query_id": result.query_id,
            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "query_text": result.query_text,
            "intent": result.intent,
            "target_location": result.target_location,
            "detected_language": result.detected_language,
            "processing_time_ms": result.processing_time_ms,
            "agents_executed": [
                {"agent_name": s.agent_name, "agent_title": s.agent_title, "duration_ms": s.duration_ms}
                for s in result.execution_trace
            ],
            "grounding_audit": result.grounding_audit,
        })
        if len(self.recent_research_traces) > 30:
            self.recent_research_traces = self.recent_research_traces[-30:]

    def process_query(
        self,
        user_query: str,
        user_location: Optional[Dict[str, float]] = None,
        location_name: Optional[str] = None,
        chat_history: Optional[List[Dict[str, Any]]] = None,
        language: str = "auto",
        attachment: Optional[Dict[str, Any]] = None,
        session_id: Optional[str] = None
    ) -> OrchestrationResult:
        start_time = time.time()
        query_id = str(uuid.uuid4())
        logger.info(f"=== [ORCA Pipeline Start] Query ID: {query_id} | '{user_query}' | Lang: {language} ===")

        execution_trace: List[AgentTraceStep] = []
        context: Dict[str, Any] = {}

        # ----------------------------------------------------
        # Step 0: Multimodal Ingestion Engine (Files, PDFs, Images)
        # ----------------------------------------------------
        attachment_data = None
        if attachment and attachment.get("base64"):
            try:
                from backend.utils.document_processor import document_processor
                doc_start = time.time()
                attachment_data = document_processor.process_attachment(
                    base64_data=attachment["base64"],
                    filename=attachment.get("filename", "marine_document"),
                    content_type=attachment.get("content_type", "")
                )
                doc_dur = round((time.time() - doc_start) * 1000, 2)
                execution_trace.append(AgentTraceStep(
                    agent_name="document_processor",
                    agent_title="0. Multimodal Ingestion Engine",
                    status="completed",
                    duration_ms=doc_dur,
                    summary=f"Ingested {attachment_data.get('file_type', 'file')}: {attachment_data.get('filename')}. Extracted {len(attachment_data.get('extracted_text', ''))} characters.",
                    output_preview={
                        "filename": attachment_data.get("filename"),
                        "file_type": attachment_data.get("file_type"),
                        "coordinates": attachment_data.get("coordinates")
                    }
                ))
                if attachment_data.get("coordinates") and not user_location:
                    user_location = {
                        "lat": attachment_data["coordinates"]["latitude"],
                        "lon": attachment_data["coordinates"]["longitude"]
                    }
            except Exception as e:
                logger.error(f"Error processing attachment in orchestrator: {e}", exc_info=True)

        # ----------------------------------------------------
        # Step 1: Planning Agent (LLM-powered orchestrator)
        # ----------------------------------------------------
        p_start = time.time()
        plan = planning_agent.plan(
            user_query=user_query,
            user_location=user_location,
            location_name=location_name,
            chat_history=chat_history
        )
        p_dur = round((time.time() - p_start) * 1000, 2)
        
        execution_trace.append(AgentTraceStep(
            agent_name="planning_agent",
            agent_title="1. Planning Agent",
            status="completed",
            duration_ms=p_dur,
            summary=f"Understood intent: '{plan.get('intent')}'. Target: {plan.get('target_location')}. Selected {len(plan.get('selected_agents', []))} agents.",
            output_preview={"intent": plan.get("intent"), "selected_agents": plan.get("selected_agents")}
        ))

        selected = plan.get("selected_agents", [])
        intent = plan.get("intent", "general_marine_query")

        # Fast-path for pure conversational greetings, out-of-domain, general marine science, project info, or any non-live question
        if (intent in ["greeting", "out_of_domain", "marine_knowledge", "project_knowledge"] or plan.get("needs_live_data") is False) and not attachment_data:
            s_start = time.time()
            synth_res = response_synthesis_agent.synthesize(
                user_query,
                plan,
                context,
                language=language,
                attachment_data=attachment_data,
                chat_history=chat_history
            )
            s_dur = round((time.time() - s_start) * 1000, 2)
            detected_lang = synth_res.get("detected_language", language)
            execution_trace.append(AgentTraceStep(
                agent_name="response_synthesis_agent",
                agent_title="8. Response Synthesis Agent",
                status="completed",
                duration_ms=s_dur,
                summary=f"Synthesized authoritative response for {intent} in language: {detected_lang}.",
                output_preview={"intent": intent, "language": detected_lang}
            ))
            map_action = self._build_map_action(plan, intent, user_query)
            total_time_ms = round((time.time() - start_time) * 1000, 2)
            result = OrchestrationResult(
                query_id=query_id,
                query_text=user_query,
                intent=intent,
                target_location=plan.get("target_location", "Indian Maritime Waters"),
                target_coordinates=plan.get("coordinates", {}),
                selected_agents=selected,
                execution_trace=execution_trace,
                synthesized_response=synth_res.get("synthesized_text", ""),
                risk_assessment=None,
                telemetry=None,
                forecast_timeline=None,
                pfz_advisories=None,
                routes=None,
                active_hazards=None,
                evidence_citations=[],
                detected_language=detected_lang,
                map_action=map_action,
                grounding_audit=synth_res.get("grounding_audit"),
                attachment_metadata=None,
                processing_time_ms=total_time_ms
            )
            self._record_research_trace(result)
            supabase_db.log_query_audit({
                "query_id": query_id,
                "user_query": user_query,
                "detected_intent": result.intent,
                "selected_agents": result.selected_agents,
                "target_location": result.target_location,
                "risk_level": "N/A",
                "processing_time_ms": total_time_ms
            })
            logger.info(f"=== [ORCA Pipeline Finished (Fast-Path)] Total time: {total_time_ms} ms ===")
            return result
        
        # ----------------------------------------------------
        # Step 2: Marine Data Retrieval Agent
        # ----------------------------------------------------
        r_start = time.time()
        retrieval_res = marine_data_retrieval_agent.execute(plan)
        r_dur = round((time.time() - r_start) * 1000, 2)
        context["marine_data_retrieval_agent"] = retrieval_res
        
        execution_trace.append(AgentTraceStep(
            agent_name="marine_data_retrieval_agent",
            agent_title="2. Marine Data Retrieval Agent",
            status="completed",
            duration_ms=r_dur,
            summary=retrieval_res["summary"],
            output_preview={"observations_retrieved": retrieval_res["observations_count"]}
        ))

        # ----------------------------------------------------
        # Steps 3–6: Run Independent Domain Agents Concurrently
        # ----------------------------------------------------
        run_ocean = "ocean_analytics_agent" in selected or plan.get("requires_pfz")
        run_weather = "weather_intelligence_agent" in selected
        run_alert = "alert_notification_agent" in selected
        run_geo = "geospatial_analysis_agent" in selected or plan.get("requires_routing")

        def _exec_ocean():
            t0 = time.time()
            res = ocean_analytics_agent.execute(plan, context)
            return res, round((time.time() - t0) * 1000, 2)

        def _exec_weather():
            t0 = time.time()
            res = weather_intelligence_agent.execute(plan, context)
            return res, round((time.time() - t0) * 1000, 2)

        def _exec_alert():
            t0 = time.time()
            res = alert_notification_agent.execute(plan, context)
            return res, round((time.time() - t0) * 1000, 2)

        def _exec_geo():
            t0 = time.time()
            res = geospatial_analysis_agent.execute(plan, context)
            return res, round((time.time() - t0) * 1000, 2)

        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            f_oc = pool.submit(_exec_ocean) if run_ocean else None
            f_wx = pool.submit(_exec_weather) if run_weather else None
            f_al = pool.submit(_exec_alert) if run_alert else None
            f_ge = pool.submit(_exec_geo) if run_geo else None

            if f_oc:
                ocean_res, o_dur = f_oc.result()
                context["ocean_analytics_agent"] = ocean_res
                execution_trace.append(AgentTraceStep(
                    agent_name="ocean_analytics_agent",
                    agent_title="3. Ocean Analytics Agent",
                    status="completed",
                    duration_ms=o_dur,
                    summary=ocean_res["summary"],
                    output_preview={"sst": ocean_res["sst_celsius"], "chl": ocean_res["chlorophyll_mg_m3"]}
                ))

            if f_wx:
                weather_res, w_dur = f_wx.result()
                context["weather_intelligence_agent"] = weather_res
                execution_trace.append(AgentTraceStep(
                    agent_name="weather_intelligence_agent",
                    agent_title="4. Weather Intelligence Agent",
                    status="completed",
                    duration_ms=w_dur,
                    summary=weather_res["summary"],
                    output_preview={"wind_kts": weather_res["wind_speed_knots"], "wave_m": weather_res["wave_height_meters"]}
                ))

            if f_al:
                alert_res, a_dur = f_al.result()
                context["alert_notification_agent"] = alert_res
                execution_trace.append(AgentTraceStep(
                    agent_name="alert_notification_agent",
                    agent_title="5. Alert & Notification Agent",
                    status="completed",
                    duration_ms=a_dur,
                    summary=alert_res["summary"],
                    output_preview={"active_hazards": alert_res["total_hazards"]}
                ))

            if f_ge:
                geo_res, g_dur = f_ge.result()
                context["geospatial_analysis_agent"] = geo_res
                execution_trace.append(AgentTraceStep(
                    agent_name="geospatial_analysis_agent",
                    agent_title="7. Geospatial Analysis Agent",
                    status="completed",
                    duration_ms=g_dur,
                    summary=geo_res["summary"],
                    output_preview={"has_routes": geo_res["has_routes"]}
                ))

        # ----------------------------------------------------
        # Step 7: Risk Assessment Agent
        # ----------------------------------------------------
        risk_obj: Optional[RiskAssessment] = None
        if "risk_assessment_agent" in selected or plan.get("requires_risk_assessment", True):
            k_start = time.time()
            risk_res = risk_assessment_agent.execute(plan, context)
            k_dur = round((time.time() - k_start) * 1000, 2)
            context["risk_assessment_agent"] = risk_res
            risk_obj = RiskAssessment(**risk_res["risk_assessment"])
            
            execution_trace.append(AgentTraceStep(
                agent_name="risk_assessment_agent",
                agent_title="6. Risk Assessment Agent",
                status="completed",
                duration_ms=k_dur,
                summary=risk_res["summary"],
                output_preview={"risk_level": risk_obj.overall_risk.value, "score": risk_obj.risk_score}
            ))

        # ----------------------------------------------------
        # Step 8: Response Synthesis Agent (ISRO & Grounded Citations)
        # ----------------------------------------------------
        s_start = time.time()
        synth_res = response_synthesis_agent.synthesize(
            user_query=user_query,
            plan=plan,
            context=context,
            language=language,
            attachment_data=attachment_data,
            chat_history=chat_history
        )
        s_dur = round((time.time() - s_start) * 1000, 2)
        detected_lang = synth_res.get("detected_language", language)
        
        execution_trace.append(AgentTraceStep(
            agent_name="response_synthesis_agent",
            agent_title="8. Response Synthesis Agent",
            status="completed",
            duration_ms=s_dur,
            summary=f"Synthesized evidence-backed marine intelligence assessment in {detected_lang}.",
            output_preview={"citations_count": len(synth_res.get("citations", [])), "language": detected_lang}
        ))

        # Assemble Telemetry Object
        marine_weather = retrieval_res.get("marine_weather", {})
        curr_m = marine_weather.get("current", {})
        ocean_data = retrieval_res.get("ocean_data", {})
        buoy_data = retrieval_res.get("buoy_data", {})
        coords = plan.get("coordinates", {})

        telemetry = OceanTelemetrySummary(
            location_name=plan.get("target_location", "Coast"),
            latitude=coords.get("latitude", 13.0827),
            longitude=coords.get("longitude", 80.2707),
            sst_celsius=ocean_data.get("sst_celsius"),
            chlorophyll_mg_m3=ocean_data.get("chlorophyll_mg_m3"),
            wind_speed_knots=curr_m.get("wind_speed_kts"),
            wind_gusts_knots=curr_m.get("wind_gusts_kts"),
            wind_direction_deg=curr_m.get("wind_direction_deg"),
            wave_height_meters=curr_m.get("wave_height_m"),
            swell_wave_height_meters=curr_m.get("swell_wave_height_m"),
            wave_period_seconds=curr_m.get("wave_period_s"),
            sea_surface_pressure_hpa=curr_m.get("surface_pressure_hpa"),
            weather_condition=curr_m.get("weather_condition"),
            data_freshness=marine_weather.get("freshness", FreshnessStatus.LIVE),
            data_age_hours=marine_weather.get("data_age_hours", 0.2)
        )

        # Extract PFZs, Routes, Hazards, Citations
        pfz_raw = context.get("ocean_analytics_agent", {}).get("pfz_advisories", [])
        pfz_advisories = [PFZAdvisory(**p) for p in pfz_raw] if pfz_raw else None

        routes_raw = context.get("geospatial_analysis_agent", {}).get("candidate_routes", [])
        routes = [CandidateRoute(**r) for r in routes_raw] if routes_raw else None

        hazards_raw = context.get("alert_notification_agent", {}).get("hazards", [])
        hazards = [HazardAdvisory(**h) for h in hazards_raw] if hazards_raw else None

        citations_raw = synth_res.get("citations", [])
        citations = [SourceCitation(**c) for c in citations_raw]

        map_action = self._build_map_action(
            plan=plan,
            intent=plan.get("intent", "general_marine_query"),
            user_query=user_query,
            pfz_advisories=pfz_advisories,
            routes=routes,
            hazards=hazards,
        )

        total_time_ms = round((time.time() - start_time) * 1000, 2)

        result = OrchestrationResult(
            query_id=query_id,
            query_text=user_query,
            intent=plan.get("intent", "general_marine_query"),
            target_location=plan.get("target_location", "Coast"),
            target_coordinates=coords,
            selected_agents=selected,
            execution_trace=execution_trace,
            synthesized_response=synth_res.get("synthesized_text", ""),
            risk_assessment=risk_obj,
            telemetry=telemetry,
            forecast_timeline=marine_weather.get("timeline"),
            pfz_advisories=pfz_advisories,
            routes=routes,
            active_hazards=hazards,
            evidence_citations=citations,
            detected_language=detected_lang,
            map_action=map_action,
            grounding_audit=synth_res.get("grounding_audit"),
            attachment_metadata={
                "filename": attachment_data.get("filename"),
                "file_type": attachment_data.get("file_type"),
                "has_coordinates": bool(attachment_data.get("coordinates")),
                "coordinates": attachment_data.get("coordinates")
            } if attachment_data else None,
            processing_time_ms=total_time_ms
        )
        self._record_research_trace(result)

        # Log audit trail
        supabase_db.log_query_audit({
            "query_id": query_id,
            "user_query": user_query,
            "detected_intent": result.intent,
            "selected_agents": result.selected_agents,
            "target_location": result.target_location,
            "risk_level": risk_obj.overall_risk.value if risk_obj else "N/A",
            "processing_time_ms": total_time_ms
        })

        logger.info(f"=== [ORCA Pipeline Finished] Total time: {total_time_ms} ms ===")
        return result

    def _build_map_action(
        self,
        plan: Dict[str, Any],
        intent: str,
        user_query: str,
        pfz_advisories: Optional[List[PFZAdvisory]] = None,
        routes: Optional[List[CandidateRoute]] = None,
        hazards: Optional[List[HazardAdvisory]] = None,
    ) -> Optional[Dict[str, Any]]:
        """Builds a structured Map synchronization payload ONLY when intent warrants map changes."""
        q_low = user_query.lower()
        explicit_map_request = any(
            k in q_low for k in [
                "on map", "on the map", "show map", "pan to", "zoom to", "locate ", "show route",
                "show pfz", "show waves", "show wind", "show currents", "show layer", "plot route",
                "नक्शे पर", "मैप पर", "नकाशावर", "வரைபடத்தில்", "മാപ്പിൽ"
            ]
        )

        # Do NOT hijack/pan/overlay the map for conversational, general Q&A, project info, or non-live chat
        if intent in ("greeting", "out_of_domain", "project_knowledge"):
            return None
        if (intent == "marine_knowledge" or plan.get("needs_live_data") is False) and not explicit_map_request:
            return None

        generic_locs = {
            "", "none", "n/a", "indian coastal waters", "orca marine domain",
            "orca multi-agent architecture", "orca ocean knowledge base", "indian coastal ports network"
        }
        map_ctrl = plan.get("map_control") if isinstance(plan.get("map_control"), dict) else {}
        coords = plan.get("coordinates") or {}
        lat = coords.get("latitude")
        lon = coords.get("longitude")
        target_loc = str(plan.get("target_location") or "")

        # Layer toggles
        valid_layers = {"pfz", "routes", "buoys", "cyclone", "ais", "lighthouses", "tss", "bathymetry", "trenches", "ports", "mpa", "restricted"}
        layers: Dict[str, bool] = {}
        for lyr in (map_ctrl.get("enable_layers") or []):
            if isinstance(lyr, str) and lyr.lower() in valid_layers:
                layers[lyr.lower()] = True

        if pfz_advisories:
            layers["pfz"] = True
        if routes:
            layers["routes"] = True
        if intent == "geofencing_and_restricted_zones" or any(k in q_low for k in ["imbl", "restricted", "geofenc", "sanctuary", "mpa", "border"]):
            layers["restricted"] = True
            layers["mpa"] = True
        if intent == "port_inquiry":
            layers["ports"] = True
        if any(k in q_low for k in ["cyclone", "storm", "depression"]) or (hazards and any(h.advisory_type == "CYCLONE" for h in hazards)):
            layers["cyclone"] = True
        if any(k in q_low for k in ["buoy", "tide", "tides"]):
            layers["buoys"] = True
        if any(k in q_low for k in ["bathymetry", "depth", "trench", "seabed"]):
            layers["bathymetry"] = True
            layers["trenches"] = True
        if any(k in q_low for k in ["coral", "reef", "biosphere"]):
            layers["mpa"] = True

        # Windy particle animation mode
        windy_mode: Optional[str] = None
        if routes or pfz_advisories:
            windy_mode = "none"
        else:
            ctrl_mode = map_ctrl.get("windy_mode")
            if ctrl_mode in ("waves", "wind", "currents", "none"):
                windy_mode = ctrl_mode
            elif any(k in q_low for k in ["current", "currents", "drift", "stream"]):
                windy_mode = "currents"
            elif any(k in q_low for k in ["wind", "gust", "gale", "cyclone", "storm", "monsoon"]):
                windy_mode = "wind"
            elif intent in ("ocean_condition_telemetry", "wave_explanation", "marine_forecast") or any(k in q_low for k in ["wave", "waves", "swell", "sea state"]):
                windy_mode = "waves"

        # Fly-to target
        fly_to = None
        has_named_target = target_loc.lower().strip() not in generic_locs
        should_pan = bool(map_ctrl.get("should_pan")) or has_named_target or bool(routes) or bool(pfz_advisories)
        if should_pan and lat is not None and lon is not None and not (intent == "marine_knowledge" and not has_named_target):
            try:
                zoom = int(map_ctrl.get("zoom") or (7 if routes else (10 if pfz_advisories or intent == "port_inquiry" else 9)))
                zoom = max(4, min(13, zoom))
                fly_to = {
                    "lat": float(lat),
                    "lon": float(lon),
                    "zoom": zoom,
                    "title": target_loc or "ORCA Intelligence Target"
                }
            except (TypeError, ValueError):
                fly_to = None

        focus_type = None
        if routes:
            focus_type = "route"
        elif pfz_advisories:
            focus_type = "pfz"
        elif windy_mode and windy_mode != "none":
            focus_type = "weather"
        elif intent == "port_inquiry":
            focus_type = "port"
        elif fly_to:
            focus_type = "location"

        if not fly_to and not layers and not windy_mode:
            return None

        return {
            "fly_to": fly_to,
            "windy_mode": windy_mode,
            "layers": layers,
            "focus_type": focus_type
        }

orca_orchestrator = ORCAOrchestrator()
