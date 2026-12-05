# ORCA — Complete Folder, Subfolder & File Reference Guide

This guide explains **every folder, subfolder, and file** inside `backend/`, `data/`, `frontend/`, and `scripts/` in plain English—covering **what it contains** and **what it is used for**.

---

## High-Level Summary of the 4 Folders

| Folder | Role in ORCA |
|---|---|
| `backend/` | Python FastAPI server, 8 collaborative AI agents, live weather/satellite/cyclone API connectors, deterministic scientific math engines (Risk, Routing, PFZ), spatial PostGIS/ray-casting layer, and multilingual/LLM utilities. |
| `data/` | Pre-cached & reference JSON/GeoJSON datasets (9 files) generated/used for INCOIS Fish Landing Center (FLC) baselines, coastal snapshots, buoys, IMD port signals, boundaries, bathymetry, and CMFRI catch stats. |
| `frontend/` | Unified React 19 + Vite 8 web & PWA application: interactive Leaflet ocean map, 60 FPS Canvas particle engine, AI copilot chat, route planner, PFZ advisor, weather dashboard, safety signals, SOS modals, PDF exporter, and 31-language UI support. |
| `scripts/` | Offline data ingestion & caching script (`download_datasets.py`) that populates and refreshes the `data/` directory. |

---

## 1. `backend/` — Server, AI Agents, Engines & APIs

### `backend/` (Root Files)
- **`backend/main.py` (131 lines):** Main FastAPI application entry point. Configures Windows selector event loop compatibility, enables CORS, registers all 9 API routers (`/api/chat`, `/api/map`, `/api/routes`, `/api/pfz`, `/api/health`, `/api/emergency`, `/api/weather`, `/api/alerts`, `/api/safety`), mounts `frontend/dist` and `/assets` + `/static`, and serves PWA routes (`/favicon.svg`, `/icons.svg`, `/manifest.webmanifest`, `/sw.js`, `/`).
- **`backend/config.py` (46 lines):** Loads `.env` variables into a typed `Settings` object: app metadata (`SIH26176`), host/port, LLM keys & model names (Gemini, Sarvam AI, OpenAI, Groq, Anthropic Claude), timeout, Supabase credentials, Open-Meteo URLs, cache TTL (`1800s`), and default coordinates (Cochin Port `9.9656, 76.2425`).

---

### `backend/agents/` — The 8 Specialized Domain Agents
Each agent wraps a specific oceanographic, safety, or AI responsibility orchestrated by `ORCAOrchestrator`:

1. **`backend/agents/planning_agent.py` (351 lines, `PlanningAgent`):** **Agent 1.** Parses the user's question. Uses a `<5 ms` deterministic pre-router for clear queries (greetings, port lookups, clear A-to-B routes) and falls back to Cloud LLM JSON extraction only for ambiguous or follow-up queries. Extracts `intent`, `needs_live_data`, coordinates, `selected_agents`, `map_control`, and current-turn `detected_language`.
2. **`backend/agents/marine_data_retrieval_agent.py` (82 lines, `MarineDataRetrievalAgent`):** **Agent 2.** Calls the live data connectors (`open_meteo`, `ocean_sst_chl`, `in_situ`) to gather current marine weather, SST, chlorophyll, buoy telemetry, and tide state for the target location.
3. **`backend/agents/ocean_analytics_agent.py` (77 lines, `OceanAnalyticsAgent`):** **Agent 3.** Analyzes Sea Surface Temperature (SST), Chlorophyll-a (`mg/m³`), thermal gradients ($\Delta T/\text{km}$), upwelling conditions, PFZ fishing zones, and catch productivity decline diagnostics.
4. **`backend/agents/weather_intelligence_agent.py` (53 lines, `WeatherIntelligenceAgent`):** **Agent 4.** Evaluates wind speed/gusts (knots), wave & swell heights, wave period, barometric pressure, and multi-hour marine forecast timelines.
5. **`backend/agents/alert_notification_agent.py` (52 lines, `AlertNotificationAgent`):** **Agent 5.** Retrieves and filters active regional hazard alerts (IMD convective lightning, cyclones/depressions, high-wave bulletins, swell surges, port danger signals).
6. **`backend/agents/risk_assessment_agent.py` (61 lines, `RiskAssessmentAgent`):** **Agent 6.** Feeds waves, wind, active hazards, geofence proximity, and data freshness into `MarineRiskEngine` to compute deterministic safety scores (`0–100`) and sailing clearance.
7. **`backend/agents/geospatial_analysis_agent.py` (93 lines, `GeospatialAnalysisAgent`):** **Agent 7.** Checks coordinates against IMBL international borders, MPAs, and naval zones via `spatial_index`, and runs `MarineRouteEngine` when sea routing is needed.
8. **`backend/agents/response_synthesis_agent.py` (2,792 lines, `ResponseSynthesisAgent`):** **Agent 8.** Combines verified engine/agent outputs into clear human-readable responses across 31 languages (via `LLMClient` or deterministic offline markdown report builder), attaches data provenance citations, and runs `GroundingVerifier` silently to prevent hallucinations.

---

### `backend/api/` — FastAPI HTTP Endpoints
- **`backend/api/alerts.py` (260 lines):** Exposes `GET /api/alerts/active` (live regional bulletins + active warning count + GDACS cyclones) and `GET /api/alerts/signals` (official 11-stage IMD Port Danger Warning Signal catalog + live port status across 40+ Indian ports).
- **`backend/api/chat.py` (315 lines):** Exposes `POST /api/chat` (main multi-agent orchestration), `POST /api/chat/stream` (SSE streaming), `POST /api/chat/transcribe` (multimodal audio STT), `POST /api/chat/voice` (voice query + radio-ready spoken summary), `/api/chat/sessions` CRUD, and `GET /api/chat/languages`.
- **`backend/api/emergency.py` (419 lines):** Exposes `GET /api/emergency/nearest-contacts`, `POST /api/emergency/sos` (`/distress`, `/broadcast`), `GET /api/emergency/mrcc` (Kochi, Mumbai, Chennai, Port Blair MRCCs), `GET /api/emergency/logs`, `GET /api/emergency/status/{dispatch_token}`, and `POST /api/emergency/cancel/{dispatch_token}`. Computes SAR ETA and formats GMDSS + VHF Ch 16 Mayday scripts.
- **`backend/api/health.py` (35 lines):** Exposes `GET /api/health` returning system status, active LLM/DB availability, and connector status.
- **`backend/api/map.py` (90 lines):** Exposes `GET /api/map/layers` returning GIS boundary GeoJSON polygons, regional SST/Chl heatmap grid, geo-located hazard alerts, coastal port markers, and buoy points for Leaflet.
- **`backend/api/pfz.py` (216 lines):** Exposes `GET /api/pfz/zones` (`/forecast`), `GET/POST /api/pfz/diagnose-decline`, `GET /api/pfz/all`, and `GET /api/pfz/local-fishermen` (handles `InlandLocationError` redirects cleanly).
- **`backend/api/routes.py` (131 lines):** Exposes `GET /api/routes/ports`, `POST /api/routes/analyze` (`/optimize` returning Route Alpha & Bravo), `POST /api/routes/waypoints`, and `POST /api/routes/reverse`.
- **`backend/api/safety.py` (139 lines):** Exposes `GET/POST /api/safety/assess` evaluating live weather, hazards, and IMBL/MPA geofences for a chosen port/coordinate and vessel profile.
- **`backend/api/weather.py` (272 lines):** Exposes `GET /api/weather/current` (`/forecast`) for live conditions + 24h+ timeline + tide benchmark, `GET /api/weather/in-situ`, and `GET /api/weather/buoys` for OMNI buoy network telemetry.

---

### `backend/data_connectors/` — External Live APIs & Fallbacks
- **`backend/data_connectors/base.py` (59 lines, `BaseDataConnector`, `get_shared_http_client`):** Abstract base class providing thread-safe TTL in-memory caching and a shared pooled `httpx.Client` (no repeated TLS handshakes).
- **`backend/data_connectors/open_meteo.py` (361 lines, `OpenMeteoMarineConnector`):** Fetches live waves, swell, period, wind speed/gusts, pressure, visibility, and weather codes from Open-Meteo Marine + Forecast APIs, with 10s cooldown & calibrated physical fallback.
- **`backend/data_connectors/ocean_sst_chl.py` (699 lines, `OceanSSTChlorophyllConnector`):** Computes real horizontal SST thermal gradients ($\Delta T/\text{km}$) using a 5-point finite-difference stencil ($\pm 0.08^\circ$) on Open-Meteo Marine, and fetches live satellite Chlorophyll-a (`mg/m³`) from NOAA CoastWatch ERDDAP (`VIIRS` / `Sentinel-3 OLCI DINEOF`), plus batched 2D spatial scans for PFZ & map layers.
- **`backend/data_connectors/advisories.py` (458 lines, `MarineAdvisoriesConnector`):** Combines live GDACS Northern Indian Ocean tropical cyclones with batched Open-Meteo conditions across 10 Indian coastal belts (`ADVISORY_REGIONS`), triggering IMD/INCOIS-threshold warnings and routine coastal status bulletins.
- **`backend/data_connectors/in_situ.py` (247 lines, `InSituSensorConnector`):** Tracks 8 Indian OMNI Deep Sea & Coastal Wave Rider buoys (`BUOY-BD08`, `AD01`, `CB01`, etc.), queries live Open-Meteo telemetry & sea-level tides (`MSL` + M2 harmonic fallback), and computes basin-aware salinity (`PSU`).
- **`backend/data_connectors/gis_boundaries.py` (216 lines, `GISBoundariesConnector`):** Loads 8 marine GIS boundary polygons (India–Sri Lanka IMBL, India–Pakistan Sir Creek IMBL, 4 MPAs, Mumbai Naval Security Zone, Indian EEZ) into `spatial_index`.

---

### `backend/database/` — Schemas, Spatial Index & Cloud Storage
- **`backend/database/models.py` (253 lines):** Pydantic v2 data schemas (`MarineObservation`, `MarineZone`, `HazardAdvisory`, `PFZAdvisory`, `RouteWaypoint`, `CandidateRoute`, `RiskAssessment`, `AgentTraceStep`, `SourceCitation`, `OceanTelemetrySummary`, `OrchestrationResult`, and status enums).
- **`backend/database/schema.sql` (116 lines):** PostgreSQL + PostGIS DDL defining `marine_observations`, `marine_zones`, `hazard_advisories`, `pfz_advisories`, and audit tables with `GIST` spatial indexes and geometry sync triggers.
- **`backend/database/spatial_index.py` (79 lines, `SpatialIndex`):** Embedded PostGIS-compatible ray-casting `point_in_polygon` and centroid distance engine used when querying intersecting or nearby restricted marine zones.
- **`backend/database/supabase.py` (72 lines, `SupabaseDB`):** Connects to Supabase PostgreSQL when `SUPABASE_URL`/`SUPABASE_KEY` are configured and reachable, with automatic in-memory fallback on DNS/network failures.

---

### `backend/orchestration/` — Multi-Agent Pipeline Controller
- **`backend/orchestration/orca_orchestrator.py` (550 lines, `ORCAOrchestrator`):** Master coordinator running Step 0 (Document ingestion) $\to$ Step 1 (Planning Agent + Fast-Path check) $\to$ Step 2 (Data Retrieval) $\to$ Steps 3–6 (4 concurrent domain agents via `ThreadPoolExecutor`) $\to$ Step 7 (Risk Assessment) $\to$ Step 8 (Response Synthesis + audit logging + map synchronization payload `map_action`).

---

### `backend/services/` — Deterministic Scientific & Language Engines
- **`backend/services/risk_engine.py` (166 lines, `MarineRiskEngine`):** Pure deterministic rule matrix scoring wave risk, wind/gust risk, lightning/cyclone/port signals, geofence alerts, and a `+8` delayed-data penalty across 4 vessel profiles (`artisanal_fishing_craft`, `mechanized_boat`, `deep_sea_trawler`, `coastal_patrol`).
- **`backend/services/route_engine.py` (1,107 lines, `MarineRouteEngine`):** Generates **Route Alpha (Direct Coastal TSS)** and **Route Bravo (Deep-Water Seaward Bypass)** across single and multi-stop routes; enforces zero landmass crossing over India, Sri Lanka, and Adam's Bridge (`_ensure_water_segments`); fetches live 96h Open-Meteo track physics; computes SOG, Admiralty fuel burn, wave drag, $\text{CO}_2$ / INR savings, and safety scores.
- **`backend/services/pfz_engine.py` (739 lines, `PotentialFishingZoneEngine`):** Rejects inland clicks (`InlandLocationError` $> 22\text{ km}$ from coast with nearest harbour redirect), constructs a 15-point offshore sea-verified lattice, scans live SST/Chl/waves, scores zones via Habitat Suitability Index (`0.36 * front + 0.42 * chl + 0.22 * sst`), and calculates round-trip + scouting fuel burn and **Net ROI %**.
- **`backend/services/grounding_verifier.py` (260 lines, `GroundingVerifier`):** Post-LLM verification gate. Normalizes Indic numerals to ASCII, checks numbers with marine units (`m`, `kts`, `°C`, `mg/m³`, `hPa`, `NM`/`km`, `hrs`, `/100`, `L`) against engine facts within tight tolerances, and verifies safety polarity (`is_safe_to_sail`).
- **`backend/services/language_service.py` (1,311 lines, `LanguageRegistry`, `LanguageService`, `MaritimeGlossary`):** Metadata registry for **31 languages** (Unicode ranges, BCP-47 voice tags, native script names), English vs. Romanized Indic detection (`looks_like_standard_english`), and inbound/outbound translation helpers via Sarvam AI / Gemini.
- **`backend/services/data_normalization.py` (88 lines, `DataNormalizationService`):** Converts and standardizes wind (`km/h`/`m/s` $\to$ `knots`), coordinates (`0–360` $\to$ `-180..180`), and timestamps into canonical `MarineObservation` objects.
- **`backend/services/freshness.py` (33 lines, `FreshnessService`):** Classifies observation age into `LIVE` (`<3h`), `NEAR_REAL_TIME` (`<12h`), `DELAYED` (`<48h`), or `HISTORICAL` (`>48h`).
- **`backend/services/validation.py` (40 lines, `DataValidationService`):** Validates physical sanity bounds (e.g., lat `-90..90`, SST `-2..40°C`, waves `0..30m`) before ingestion.

---

### `backend/utils/` — Shared Utilities
- **`backend/utils/llm_client.py` (1,226 lines, `LLMClient`):** Multi-provider AI client with automatic fallback order: Google Gemini (`gemini-3.1-flash-lite-preview`) $\to$ Sarvam AI $\to$ Groq $\to$ OpenAI $\to$ Anthropic Claude $\to$ Local Deterministic Grounded Engine. Also implements Gemini multimodal voice transcription (`transcribe_audio`), markdown translation, and script/keyword language detection.
- **`backend/utils/geo.py` (416 lines):** Registry of **70 Indian & regional coastal hubs** (`COASTAL_PORT_REGISTRY`), multilingual port name geocoding (`resolve_location_name`), Haversine distance, nautical mile conversion, compass bearing, 16-point cardinal conversion, and coastal boundary longitudes (`get_west_coast_lon`, `get_east_coast_lon`).
- **`backend/utils/document_processor.py` (272 lines, `DocumentProcessor`):** Processes base64 chat attachments—images (dimensions + GPS EXIF extraction via Pillow), PDFs, `.docx` files, and plain text/CSV/JSON—to extract text and coordinates.
- **`backend/utils/logger.py` (23 lines, `setup_logger`):** Configures clean stdout logging with `[ORCA]` timestamps.

---

## 2. `data/` — Cached JSON & GeoJSON Datasets (9 Files)

All 9 files live directly inside `c:\ORCA_FINAL\data/` (no subfolders):

1. **`data/local_fishermen_pfz.json` (8,476 bytes):** Curated INCOIS Fish Landing Center (FLC) artisanal nearshore fishing baselines (`8` zones). **Actively loaded at runtime** by `pfz_engine.py` and `/api/pfz/local-fishermen`.
2. **`data/incois_pfz_zones.json` (3,318 bytes):** Curated INCOIS offshore commercial PFZ baseline zones (`5` zones with depth, species, SST, Chl). **Actively loaded at runtime** by `pfz_engine.py` and `/api/pfz/all`.
3. **`data/live_marine_weather.json` (4,114 bytes):** Snapshot of Open-Meteo marine weather across 10 major Indian harbors generated by `scripts/download_datasets.py`.
4. **`data/noaa_isro_sst_chl_grid.json` (7,668 bytes):** Snapshot of 14 coastal shelf monitoring stations (SST, ocean currents, wave height, Chlorophyll-a) generated by `download_datasets.py`.
5. **`data/incois_omni_buoy_telemetry.json` (2,436 bytes):** Reference snapshot of 8 INCOIS/NIOT OMNI deep-sea and coastal Wave Rider buoys (`AD01`, `BD08`, `CB01`, etc.).
6. **`data/imd_port_danger_signals.json` (2,633 bytes):** Reference definitions for IMD Port Danger Signals 1–11 and sample active status across 7 major Indian ports.
7. **`data/maritime_boundaries.geojson` (4,143 bytes):** GeoJSON FeatureCollection containing 5 sample polygons (Gulf of Mannar, Malvan, Gahirmatha MPAs, India–Sri Lanka IMBL, Kochi naval corridor). *(Runtime uses the expanded 8-zone `GISBoundariesConnector`.)*
8. **`data/gebco_bathymetry_soundings.json` (914 bytes):** Reference GEBCO depth profiles (`min_depth_m`, `max_depth_m`, `shelf_edge_nm`) for 4 major Indian navigation corridors.
9. **`data/cmfri_fish_landings_stats.json` (1,632 bytes):** ICAR-CMFRI 2024–2025 reference commercial catch statistics, mechanized vessel counts, and peak seasons for 5 Indian coastal states (Kerala, Tamil Nadu, Gujarat, Maharashtra, Andhra Pradesh).

---

## 3. `frontend/` — React 19 + Vite 8 Web App & PWA

### `frontend/` (Root Files & Generated Subfolders)
- **`frontend/package.json` (27 lines) & `package-lock.json`:** Defines npm scripts (`dev`, `build`, `lint`, `preview`) and dependencies (`react` `19.2.8`, `react-dom`, `leaflet` `1.9.4`, `lucide-react`, `jspdf` `4.2.1`, `canvas-confetti`, `vite` `8.2.2`, `oxlint`).
- **`frontend/vite.config.js` (25 lines):** Configures Vite React plugin, dev API proxy (`/api` $\to$ `http://127.0.0.1:8000`), and production build output (`outDir: 'dist'`).
- **`frontend/index.html` (1,395 bytes):** HTML shell loading Google Fonts, PWA manifest, root `<div id="root">`, and `src/main.jsx`.
- **`frontend/.oxlintrc.json` (231 bytes):** Fast JS/JSX linter rules for `npm run lint`.
- **`frontend/.gitignore` (253 bytes) & `README.md` (1,009 bytes):** Frontend git ignore and React+Vite template readme.
- **`frontend/node_modules/` *(generated)*:** Installed npm packages (not committed to Git).
- **`frontend/dist/` *(generated)*:** Compiled production HTML/CSS/JS assets created by `npm run build` and served by FastAPI.

### `frontend/public/` — Static & PWA Assets
- **`frontend/public/manifest.webmanifest` (656 bytes):** Web App Manifest allowing ORCA to be installed as an offline-capable PWA on mobile/desktop.
- **`frontend/public/sw.js` (202 lines):** Service Worker that pre-caches app shell assets and caches CartoDB/Esri/OpenSeaMap map tiles (`Stale-While-Revalidate`) for weak coastal/offshore connectivity.
- **`frontend/public/favicon.svg` & `icons.svg`:** App icon and SVG symbol sprites.

### `frontend/src/` — React Application Source
- **`frontend/src/main.jsx` (28 lines):** React entry point wrapping `<App />` in `<LanguageProvider>` and registering the PWA service worker (`sw.js`).
- **`frontend/src/App.jsx` (887 lines):** Main application shell managing navigation tabs (`Command Center`, `Ask ORCA`, `Safe Routes`, `PFZ Hotspots`, `Ocean Weather`, `Safety & Alerts`), draggable desktop split-dock width, mobile layout, offline banner, Map $\leftrightarrow$ Chat bridge, and Emergency/Alert modals.
- **`frontend/src/index.css` (6,677 lines) & `App.css` (184 lines):** Global stylesheet (design tokens, header, navigation, Leaflet map overlays, chat UI, cards, and responsive mobile media queries).

### `frontend/src/assets/`
- **`hero.png`, `react.svg`, `vite.svg`:** Static image/vector assets bundled by Vite.

### `frontend/src/components/` — UI Modules (12 Components)
1. **`Header.jsx` (147 lines):** Top navbar with ORCA logo, clean `SOS` button, custom `English ▾` language popover selector (31 languages), and Alerts Bell with live active-warning badge.
2. **`MapStage.jsx` (1,111 lines):** Full interactive Leaflet ocean map supporting 4 basemaps (Esri Satellite, CartoDB Dark/Light, OpenSeaMap), `WindyCanvasEngine` overlay, vector layers (PFZ rings, Route Alpha/Bravo tracks, draggable A/B/Stop pins, IMBL/MPA polygons, ports, buoys, radar beacons), live cursor lat/lon readout, and route pick mode.
3. **`MapLayersDrawer.jsx` (202 lines):** Slide-out drawer on the map to switch basemaps, animated weather modes, and 12 vector map overlays.
4. **`WindyToolrail.jsx` (82 lines) & `WindyLegend.jsx` (152 lines):** Floating mode switcher (`Wind`, `Waves`, `Currents`, `SST`, `Chl-a`, play/pause, speed) and unit-switching color scale legend with hover telemetry readout.
5. **`AskOrcaChat.jsx` (1,781 lines):** Multi-session AI copilot chat HUD with markdown tables, quick-action chips, `MediaRecorder` + Web Speech voice dictation, regional TTS readout, file/image attachment upload, interactive safety gauge charts, and chat-to-PDF export.
6. **`RoutePlanner.jsx` (1,560 lines):** Google-Maps-style sea voyage planner with Origin/Destination/Stop autocomplete (70 hubs), map point picking, Vessel Speed & Max Draft inputs, Compass Steering HUD, Route Alpha vs. Bravo comparison, Waypoint Trajectory timeline, dual-route PDF download, and an inline clean GMDSS SOS Emergency modal.
7. **`PFZAdvisor.jsx` (1,435 lines):** Potential Fishing Zone explorer with 50+ Indian fishing harbours grouped by state, vessel fleet presets (Motorized FRP Skiff, Traditional Canoe, Gillnetter, Deep-Sea Trawler, Custom), live HSI/fuel/ROI breakdown, inland click redirect, and PFZ PDF export.
8. **`WeatherDashboard.jsx` (995 lines):** Marine meteorology hub with state-grouped ports, live wind compass dial, 24h wave sparkline, swell/wind/pressure/SST KPIs, hourly forecast timeline, and OMNI buoy array telemetry.
9. **`SafetyAlerts.jsx` (734 lines):** Interactive Safety & Signals center combining the 11-stage IMD Port Warning Signal visual guide (day shapes & night lights), live port signal matrix, and deterministic boat-risk evaluator.
10. **`AlertNotificationModal.jsx` (611 lines):** Pop-up triggered by the top-right Bell showing live coastal sector status & hazard warnings, category filter pills (`All Sectors`, `Warnings`, `Cyclone`, `High Waves`, `Lightning / Squall`), live wave/wind/pressure chips, affected harbours, and `"View on Map"` navigation.
11. **`EmergencyModal.jsx` (370 lines):** Header `SOS` emergency dispatch terminal with live GPS fix, DMS coordinates, nearest port/MRCC discovery, Mayday transmission, confetti/confirmation state, and SOS Receipt PDF download.

### `frontend/src/context/`
- **`LanguageContext.jsx` (112 lines, `LanguageProvider`, `useLanguage`):** Holds selected UI language (`localStorage`), provides `t(key, fallback)` translation function, and runs a `MutationObserver` + `walkAndTranslateDOM` so dynamic React UI labels translate live.

### `frontend/src/data/`
- **`ports.js` (118 lines):** Exports `FISHING_HARBOURS`, `COMMERCIAL_PORTS`, `ALL_COASTAL_HUBS`, `WEATHER_AND_SAFETY_HUBS`, and `groupByState` helper used across Route Planner, PFZ Advisor, Weather Dashboard, Safety Alerts, and MapStage.

### `frontend/src/engine/`
- **`WindyCanvasEngine.js` (893 lines):** Custom 60 FPS HTML5 Canvas 2D engine rendering animated wind/wave/current streamlines and SST/Chlorophyll thermal fields, using `isDeepInland()` watertight coastline polygons so ocean particles clip cleanly at Indian/Sri Lankan/Arabian/African coasts.

### `frontend/src/translations/`
- **`translations.js` (10,612 lines):** Large client-side localization dictionary (`SUPPORTED_LANGUAGES`, `TRANSLATIONS`, `PHRASE_DICTIONARY`, `walkAndTranslateDOM`) enabling instant UI translation across supported Indian coastal and global languages.

### `frontend/src/utils/`
- **`pdfExport.js` (501 lines):** Client-side `jsPDF` report generators for:
  - `exportRoutePlanPDF` (Route Alpha & Bravo comparison + full paginated waypoint tables + SAR contacts)
  - `exportPFZAdvisoryPDF` (INCOIS PFZ hotspots, species, fuel & ROI)
  - `exportChatBriefingPDF` (AI conversation intelligence summary)
  - `exportSOSReceiptPDF` (official GMDSS SOS distress dispatch receipt)

---

## 4. `scripts/` — Data Ingestion Script

Contains 1 file inside `c:\ORCA_FINAL\scripts/`:

- **`scripts/download_datasets.py` (478 lines):** Standalone CLI ingestion & caching engine (`python scripts/download_datasets.py`). Runs 8 sequential dataset builders to populate `c:\ORCA_FINAL\data/`:
  1. `fetch_open_meteo_marine()` $\to$ `data/live_marine_weather.json` (10 harbors)
  2. `generate_incois_pfz_dataset()` $\to$ `data/incois_pfz_zones.json`
  3. `generate_sst_chlorophyll_grid()` $\to$ `data/noaa_isro_sst_chl_grid.json` (14 shelf stations)
  4. `generate_incois_buoy_dataset()` $\to$ `data/incois_omni_buoy_telemetry.json`
  5. `generate_imd_danger_signals()` $\to$ `data/imd_port_danger_signals.json`
  6. `generate_cached_gis_boundaries()` $\to$ `data/maritime_boundaries.geojson`
  7. `generate_gebco_bathymetry()` $\to$ `data/gebco_bathymetry_soundings.json`
  8. `generate_cmfri_catch_statistics()` $\to$ `data/cmfri_fish_landings_stats.json`
