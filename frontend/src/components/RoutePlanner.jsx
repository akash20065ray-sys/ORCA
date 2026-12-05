import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Compass,
  Navigation,
  Crosshair,
  Download,
  RotateCcw,
  MapPin,
  ArrowUpDown,
  X,
  AlertOctagon,
  Radio,
  Anchor,
  ShieldAlert,
  Copy,
  Check,
  LifeBuoy,
  Plus
} from 'lucide-react';
import { exportRoutePlanPDF, exportSOSReceiptPDF } from '../utils/pdfExport';
import { useLanguage } from '../context/LanguageContext';
import { ALL_COASTAL_HUBS } from '../data/ports';

const POPULAR_PORTS = ALL_COASTAL_HUBS;

const findNearestPortName = (lat, lon) => {
  let nearest = null;
  let minDist = Infinity;
  for (const p of POPULAR_PORTS) {
    const d = Math.hypot(p.lat - lat, p.lon - lon);
    if (d < minDist) {
      minDist = d;
      nearest = p;
    }
  }
  if (nearest && minDist < 0.18) {
    return nearest.name;
  }
  return `${lat.toFixed(4)}°N, ${lon.toFixed(4)}°E`;
};

export default function RoutePlanner({
  onFocusRoute,
  onUpdateShipLocation,
  pickingMode = null,
  onStartPickOnMap = null,
  pickedMapLocation = null,
  draggedEndpoint = null,
  onUpdateEndpoints = null,
}) {
  const { t } = useLanguage();
  // Google Maps Style Location Search States (Departure A and Destination B)
  const [originQuery, setOriginQuery] = useState('Cochin Port (Kochi)');
  const [originCoords, setOriginCoords] = useState({ lat: 9.9656, lon: 76.2425, name: 'Cochin Port (Kochi)' });

  const [destQuery, setDestQuery] = useState('Port of Colombo (Sri Lanka)');
  const [destCoords, setDestCoords] = useState({ lat: 6.9497, lon: 79.8433, name: 'Port of Colombo (Sri Lanka)' });

  const [showOriginDropdown, setShowOriginDropdown] = useState(false);
  const [showDestDropdown, setShowDestDropdown] = useState(false);
  const [stops, setStops] = useState([]); // Intermediate stops: { id, query, lat, lon, name, showDropdown }
  const [downloadToast, setDownloadToast] = useState(null);

  const [cruisingSpeed, setCruisingSpeed] = useState(12.0);
  const [vesselDraft, setVesselDraft] = useState(3.2);
  const [isOptimizing, setIsOptimizing] = useState(false);
  const [routes, setRoutes] = useState(null);
  const [activeRouteIndex, setActiveRouteIndex] = useState(1); // Default to Bravo (Optimal)

  // SOS Maritime Emergency States
  const [showSosModal, setShowSosModal] = useState(false);
  const [nearestContacts, setNearestContacts] = useState(null);
  const [isLoadingContacts, setIsLoadingContacts] = useState(false);
  const [sosTargetRecipient, setSosTargetRecipient] = useState('ALL_STATIONS'); // 'ALL_STATIONS' | 'NEAREST_SHIP' | 'NEAREST_PORT' | 'MRCC'
  const [sosDistressType, setSosDistressType] = useState('ENGINE_FAILURE_DRIFT');
  const [sosCrewCount, setSosCrewCount] = useState(4);
  const [sosVesselId, setSosVesselId] = useState('IND-KL-07-ORCA');
  const [isDispatchingSos, setIsDispatchingSos] = useState(false);
  const [sosDistressResult, setSosDistressResult] = useState(null);
  const [copiedVoiceScript, setCopiedVoiceScript] = useState(false);

  // Track timestamps of map clicks / drags to prevent repeat firing
  const lastPickedTimestampRef = useRef(null);
  const lastDraggedTimestampRef = useRef(null);

  // Filter Port Suggestions across Commercial Seaports & Fishing Harbours
  const originSuggestions = useMemo(() => {
    if (!originQuery) return POPULAR_PORTS.slice(0, 10);
    const q = originQuery.toLowerCase().trim();
    return POPULAR_PORTS.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.state.toLowerCase().includes(q) ||
        (p.category && p.category.toLowerCase().includes(q))
    ).slice(0, 12);
  }, [originQuery]);

  const destSuggestions = useMemo(() => {
    if (!destQuery) return POPULAR_PORTS.slice(0, 10);
    const q = destQuery.toLowerCase().trim();
    return POPULAR_PORTS.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.state.toLowerCase().includes(q) ||
        (p.category && p.category.toLowerCase().includes(q))
    ).slice(0, 12);
  }, [destQuery]);

  // Synchronize endpoints with MapStage parent
  useEffect(() => {
    if (onUpdateEndpoints) {
      onUpdateEndpoints({ origin: originCoords, destination: destCoords });
    }
  }, [originCoords, destCoords, onUpdateEndpoints]);

  // Synchronize Ship Location Telemetry
  useEffect(() => {
    if (onUpdateShipLocation) {
      onUpdateShipLocation(originCoords);
    }
  }, [originCoords, onUpdateShipLocation]);

  // Toast feedback helper
  const triggerToast = (msg) => {
    setDownloadToast(msg);
    setTimeout(() => setDownloadToast(null), 2800);
  };

  // Route calculation execution (supports Departure -> optional Stops -> Destination)
  const executeRouteCalculation = useCallback(
    async (origObj = originCoords, destObj = destCoords, stopsList = stops) => {
      setIsOptimizing(true);

      const origStr = `${origObj.lat}, ${origObj.lon}`;
      const destStr = `${destObj.lat}, ${destObj.lon}`;
      const validStops = (stopsList || [])
        .filter((s) => s && s.lat != null && s.lon != null && !isNaN(s.lat) && !isNaN(s.lon))
        .map((s) => `${s.lat}, ${s.lon}`);

      try {
        const res = await fetch('/api/routes/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            origin: origStr,
            destination: destStr,
            stops: validStops,
            vessel_speed_knots: cruisingSpeed,
            vessel_draft_meters: vesselDraft,
          }),
        });

        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        setRoutes(data);
        const recIdx = data.findIndex((r) => (r.recommendation_verdict || '').startsWith('RECOMMENDED'));
        const chosenIdx = recIdx >= 0 ? recIdx : (data.length > 1 ? 1 : 0);
        setActiveRouteIndex(chosenIdx);
        if (onFocusRoute && data && data.length > 0) {
          onFocusRoute(data[chosenIdx] || data[0]);
        }
      } catch (err) {
        console.error('Route calculation error:', err);
      } finally {
        setIsOptimizing(false);
      }
    },
    [originCoords, destCoords, stops, cruisingSpeed, vesselDraft, onFocusRoute]
  );

  // Initial calculation on component mount
  useEffect(() => {
    executeRouteCalculation();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Handle map selection picked by user in MapStage
  useEffect(() => {
    if (!pickedMapLocation || !pickedMapLocation.timestamp) return;
    if (pickedMapLocation.timestamp === lastPickedTimestampRef.current) return;
    lastPickedTimestampRef.current = pickedMapLocation.timestamp;

    const { target, lat, lon } = pickedMapLocation;
    const label = findNearestPortName(lat, lon);

    if (target === 'origin') {
      const newOrig = { lat, lon, name: label };
      setOriginQuery(label);
      setOriginCoords(newOrig);
      setShowOriginDropdown(false);
      executeRouteCalculation(newOrig, destCoords, stops);
      triggerToast(`📍 Departure set: ${label}`);
    } else if (target === 'destination') {
      const newDest = { lat, lon, name: label };
      setDestQuery(label);
      setDestCoords(newDest);
      setShowDestDropdown(false);
      executeRouteCalculation(originCoords, newDest, stops);
      triggerToast(`🎯 Destination set: ${label}`);
    } else if (typeof target === 'string' && target.startsWith('stop-')) {
      const stopIdx = parseInt(target.replace('stop-', ''), 10);
      if (!isNaN(stopIdx)) {
        const nextStops = stops.map((s, idx) =>
          idx === stopIdx ? { ...s, query: label, name: label, lat, lon, showDropdown: false } : s
        );
        setStops(nextStops);
        executeRouteCalculation(originCoords, destCoords, nextStops);
        triggerToast(`⚓ Stop ${stopIdx + 1} set: ${label}`);
      }
    }
  }, [pickedMapLocation, destCoords, originCoords, stops, executeRouteCalculation]);

  // Handle draggable endpoint pin movements from MapStage
  useEffect(() => {
    if (!draggedEndpoint || !draggedEndpoint.timestamp) return;
    if (draggedEndpoint.timestamp === lastDraggedTimestampRef.current) return;
    lastDraggedTimestampRef.current = draggedEndpoint.timestamp;

    const { endpoint, lat, lon } = draggedEndpoint;
    const label = findNearestPortName(lat, lon);

    if (endpoint === 'origin') {
      const newOrig = { lat, lon, name: label };
      setOriginQuery(label);
      setOriginCoords(newOrig);
      executeRouteCalculation(newOrig, destCoords, stops);
      triggerToast(`📍 Departure adjusted: ${lat.toFixed(4)}°N, ${lon.toFixed(4)}°E`);
    } else if (endpoint === 'destination') {
      const newDest = { lat, lon, name: label };
      setDestQuery(label);
      setDestCoords(newDest);
      executeRouteCalculation(originCoords, newDest, stops);
      triggerToast(`🎯 Destination adjusted: ${lat.toFixed(4)}°N, ${lon.toFixed(4)}°E`);
    } else if (typeof endpoint === 'string' && endpoint.startsWith('stop-')) {
      const stopIdx = parseInt(endpoint.replace('stop-', ''), 10);
      if (!isNaN(stopIdx)) {
        const nextStops = stops.map((s, idx) =>
          idx === stopIdx ? { ...s, query: label, name: label, lat, lon, showDropdown: false } : s
        );
        setStops(nextStops);
        executeRouteCalculation(originCoords, destCoords, nextStops);
        triggerToast(`⚓ Stop ${stopIdx + 1} adjusted: ${lat.toFixed(4)}°N, ${lon.toFixed(4)}°E`);
      }
    }
  }, [draggedEndpoint, destCoords, originCoords, stops, executeRouteCalculation]);

  // Live GPS Detector (Sets Departure to user's real hardware location)
  const handleDetectGPS = () => {
    if ('geolocation' in navigator) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = +pos.coords.latitude.toFixed(4);
          const lon = +pos.coords.longitude.toFixed(4);
          const label = `GPS Fix: ${lat}°N, ${lon}°E`;
          const newOrig = { lat, lon, name: label };
          setOriginQuery(label);
          setOriginCoords(newOrig);
          setShowOriginDropdown(false);
          executeRouteCalculation(newOrig, destCoords);
          triggerToast('🎯 Device GPS position locked as Departure');
        },
        () => {
          const newOrig = { lat: 9.9656, lon: 76.2425, name: 'Cochin Port (Kochi)' };
          setOriginQuery('Cochin Port (Kochi)');
          setOriginCoords(newOrig);
          executeRouteCalculation(newOrig, destCoords);
          triggerToast('GPS not accessible, defaulted to Cochin Port');
        }
      );
    }
  };

  // Reverse / Swap Route (Google Maps style, including intermediate stops)
  const handleSwapEndpoints = () => {
    const tempQuery = originQuery;
    const tempCoords = originCoords;
    const reversedStops = [...stops].reverse();

    setOriginQuery(destQuery);
    setOriginCoords(destCoords);

    setDestQuery(tempQuery);
    setDestCoords(tempCoords);
    setStops(reversedStops);

    executeRouteCalculation(destCoords, tempCoords, reversedStops);
    triggerToast('⇅ Route reversed: Departure, stops & Destination swapped');
  };

  // Multi-Stop Handlers
  const handleAddStop = () => {
    if (stops.length >= 6) {
      triggerToast('Maximum 6 intermediate stops per voyage');
      return;
    }
    const newStop = {
      id: `stop-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      query: '',
      name: '',
      lat: null,
      lon: null,
      showDropdown: true,
    };
    setStops((prev) => [...prev, newStop]);
  };

  const handleRemoveStop = (idx) => {
    const nextStops = stops.filter((_, i) => i !== idx);
    setStops(nextStops);
    executeRouteCalculation(originCoords, destCoords, nextStops);
  };

  const handleSelectStopPort = (idx, port) => {
    const nextStops = stops.map((s, i) =>
      i === idx
        ? { ...s, query: port.name, name: port.name, lat: port.lat, lon: port.lon, showDropdown: false }
        : s
    );
    setStops(nextStops);
    executeRouteCalculation(originCoords, destCoords, nextStops);
  };

  const handleStopBlur = (idx) => {
    setTimeout(() => {
      setStops((prev) =>
        prev.map((s, i) => {
          if (i !== idx) return s;
          const updated = { ...s, showDropdown: false };
          const coordMatch = (s.query || '').match(/([+-]?\d+(?:\.\d+)?)\s*[,/ ]+\s*([+-]?\d+(?:\.\d+)?)/);
          if (coordMatch) {
            const lat = parseFloat(coordMatch[1]);
            const lon = parseFloat(coordMatch[2]);
            if (!isNaN(lat) && !isNaN(lon)) {
              const label = findNearestPortName(lat, lon);
              updated.lat = lat;
              updated.lon = lon;
              updated.name = label;
              executeRouteCalculation(
                originCoords,
                destCoords,
                prev.map((x, xi) => (xi === idx ? updated : x))
              );
            }
          }
          return updated;
        })
      );
    }, 200);
  };

  const getStopSuggestions = (qText) => {
    if (!qText) return POPULAR_PORTS.slice(0, 10);
    const q = qText.toLowerCase().trim();
    return POPULAR_PORTS.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.state.toLowerCase().includes(q) ||
        (p.category && p.category.toLowerCase().includes(q))
    ).slice(0, 12);
  };

  // Select a port from Autocomplete dropdown
  const handleSelectOriginPort = (port) => {
    const newOrig = { lat: port.lat, lon: port.lon, name: port.name };
    setOriginQuery(port.name);
    setOriginCoords(newOrig);
    setShowOriginDropdown(false);
    executeRouteCalculation(newOrig, destCoords);
  };

  const handleSelectDestPort = (port) => {
    const newDest = { lat: port.lat, lon: port.lon, name: port.name };
    setDestQuery(port.name);
    setDestCoords(newDest);
    setShowDestDropdown(false);
    executeRouteCalculation(originCoords, newDest);
  };

  // Parse raw coordinate strings typed in by user
  const handleOriginBlur = () => {
    setTimeout(() => {
      setShowOriginDropdown(false);
      const coordMatch = originQuery.match(/([+-]?\d+(?:\.\d+)?)\s*[,/ ]+\s*([+-]?\d+(?:\.\d+)?)/);
      if (coordMatch) {
        const lat = parseFloat(coordMatch[1]);
        const lon = parseFloat(coordMatch[2]);
        if (!isNaN(lat) && !isNaN(lon)) {
          const label = findNearestPortName(lat, lon);
          const newOrig = { lat, lon, name: label };
          setOriginCoords(newOrig);
          executeRouteCalculation(newOrig, destCoords);
        }
      }
    }, 200);
  };

  const handleDestBlur = () => {
    setTimeout(() => {
      setShowDestDropdown(false);
      const coordMatch = destQuery.match(/([+-]?\d+(?:\.\d+)?)\s*[,/ ]+\s*([+-]?\d+(?:\.\d+)?)/);
      if (coordMatch) {
        const lat = parseFloat(coordMatch[1]);
        const lon = parseFloat(coordMatch[2]);
        if (!isNaN(lat) && !isNaN(lon)) {
          const label = findNearestPortName(lat, lon);
          const newDest = { lat, lon, name: label };
          setDestCoords(newDest);
          executeRouteCalculation(originCoords, newDest);
        }
      }
    }, 200);
  };

  const currentRoute = routes && routes.length > 0 ? routes[activeRouteIndex] : null;
  const nextWaypoint = currentRoute && currentRoute.waypoints && currentRoute.waypoints.length > 1 ? currentRoute.waypoints[1] : null;
  const depWaypoint = currentRoute && currentRoute.waypoints && currentRoute.waypoints.length > 0 ? currentRoute.waypoints[0] : null;

  // Real-time live Open-Meteo departure telemetry state (synced from weather API & live route physics)
  const [liveDepWeather, setLiveDepWeather] = useState(null);
  useEffect(() => {
    let active = true;
    fetch(`/api/weather/current?lat=${originCoords.lat.toFixed(4)}&lon=${originCoords.lon.toFixed(4)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((d) => {
        if (active && d) setLiveDepWeather(d);
      })
      .catch(() => {});
    return () => { active = false; };
  }, [originCoords.lat, originCoords.lon]);

  const shipWind = depWaypoint?.wind_speed_kts ?? liveDepWeather?.current?.wind_speed_kts ?? null;
  const shipWindDir = depWaypoint?.wind_direction_deg ?? currentRoute?.departure_wind_dir_deg ?? liveDepWeather?.current?.wind_direction_deg ?? null;
  const shipWave = depWaypoint?.wave_height_m ?? liveDepWeather?.current?.wave_height_m ?? null;
  const shipSST = currentRoute?.departure_sst_c ?? liveDepWeather?.current?.sea_surface_temperature_c ?? null;

  const seaStateLabel = useMemo(() => {
    if (shipWave == null) return 'Loading...';
    const w = Number(shipWave);
    if (w < 0.1) return 'State 1 · Calm';
    if (w < 0.5) return 'State 2 · Smooth';
    if (w < 1.25) return 'State 3 · Slight';
    if (w < 2.5) return 'State 4 · Moderate';
    if (w < 4.0) return 'State 5 · Rough';
    return 'State 6 · Very Rough';
  }, [shipWave]);

  // Direct Download: Download Official Maritime Passage Plan directly to user's Downloads folder (No print/save dialog)
  const handleDownloadPDF = () => {
    if (!currentRoute) return;
    const origName = originQuery || 'Departure';
    const destName = destQuery || 'Destination';

    try {
      exportRoutePlanPDF(currentRoute, origName, destName, routes, {
        stops,
        cruisingSpeed,
        vesselDraft,
      });
      triggerToast('Complete Route Alpha & Bravo passage plan PDF downloaded');
    } catch (err) {
      console.error('Failed to export passage plan PDF:', err);
      triggerToast('Error generating PDF document');
    }
  };

  // Fetch Nearest Ships, Port, and Coast Guard MRCC Station
  const fetchNearestEmergencyContacts = useCallback(async (lat, lon) => {
    setIsLoadingContacts(true);
    try {
      const res = await fetch(`/api/emergency/nearest-contacts?lat=${lat}&lon=${lon}`);
      if (res.ok) {
        const data = await res.json();
        setNearestContacts(data);
      }
    } catch (e) {
      console.error('Failed to query emergency contacts:', e);
    } finally {
      setIsLoadingContacts(false);
    }
  }, []);

  // Trigger contact discovery whenever SOS modal opens
  useEffect(() => {
    if (showSosModal) {
      const targetLat = originCoords?.lat || 9.9656;
      const targetLon = originCoords?.lon || 76.2425;
      fetchNearestEmergencyContacts(targetLat, targetLon);
    }
  }, [showSosModal, originCoords, fetchNearestEmergencyContacts]);

  // Transmit Official GMDSS Distress Signal
  const handleBroadcastSOS = async () => {
    setIsDispatchingSos(true);
    try {
      const targetLat = originCoords?.lat || 9.9656;
      const targetLon = originCoords?.lon || 76.2425;
      const payload = {
        vessel_id: sosVesselId,
        callsign: 'ORCA-INDIA',
        latitude: targetLat,
        longitude: targetLon,
        crew_count: sosCrewCount,
        distress_type: sosDistressType,
        target_recipient: sosTargetRecipient,
        sea_state: nearestContacts?.sea_state_summary || undefined,
        description: `Vessel reporting ${sosDistressType.replace(/_/g, ' ').toLowerCase()} near ${originCoords?.name || `${targetLat.toFixed(3)}N, ${targetLon.toFixed(3)}E`}. Immediate SAR assistance requested.`
      };

      const res = await fetch('/api/emergency/broadcast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (res.ok) {
        const data = await res.json();
        setSosDistressResult(data);
        triggerToast(`🚨 SOS MAYDAY Beacon Transmitted: ${data.dispatch_token}`);
      }
    } catch (err) {
      console.error('Failed to broadcast SOS', err);
    } finally {
      setIsDispatchingSos(false);
    }
  };

  // Stand Down SOS Beacon
  const handleCancelSOS = async () => {
    if (!sosDistressResult?.dispatch_token) {
      setSosDistressResult(null);
      return;
    }
    try {
      await fetch(`/api/emergency/cancel/${sosDistressResult.dispatch_token}?reason=Vessel+stabilized+or+false+alarm`, {
        method: 'POST'
      });
      setSosDistressResult(null);
      triggerToast('Distress Beacon Stood Down with Coast Guard MRCC');
    } catch (e) {
      setSosDistressResult(null);
    }
  };

  const handleCopyVoiceScript = () => {
    if (!sosDistressResult?.voice_mayday_script) return;
    navigator.clipboard.writeText(sosDistressResult.voice_mayday_script);
    setCopiedVoiceScript(true);
    setTimeout(() => setCopiedVoiceScript(false), 2500);
    triggerToast('Voice Mayday VHF script copied to clipboard');
  };

  // Reset to default starting configuration: Kochi -> Colombo at 12 kt, 3.2 m draft
  const handleResetDefaults = () => {
    const orig = { lat: 9.9656, lon: 76.2425, name: 'Cochin Port (Kochi)' };
    const dest = { lat: 6.9497, lon: 79.8433, name: 'Port of Colombo (Sri Lanka)' };

    setOriginQuery('Cochin Port (Kochi)');
    setOriginCoords(orig);

    setDestQuery('Port of Colombo (Sri Lanka)');
    setDestCoords(dest);
    setStops([]);

    setCruisingSpeed(12.0);
    setVesselDraft(3.2);

    executeRouteCalculation(orig, dest, []);
    triggerToast('Reset to default Cochin Port → Colombo route');
  };

  return (
    <div className="route-planner-panel">
      {/* Panel Header with Small Single PDF Download Button & Default Reset */}
      <div className="panel-header">
        <div className="panel-header-left">
          <Compass size={20} className="panel-header-icon" />
          <div>
            <h3 className="panel-title">{t('routeTitle', 'Dynamic Route Optimization')}</h3>
            <span className="panel-sub">COLREGS Rule 10 & Real-Time Compass Waypoint Steering</span>
          </div>
        </div>

        {/* Top Action Controls: SOS, PDF & Reset */}
        <div className="panel-header-actions">
          <button
            type="button"
            className="btn-route-header-sos"
            onClick={() => setShowSosModal(true)}
            title="Open GMDSS Mayday Emergency Distress Dispatch"
          >
            <LifeBuoy size={13} strokeWidth={2.2} />
            <span>SOS</span>
          </button>

          <button
            type="button"
            className="btn-route-header-download"
            onClick={handleDownloadPDF}
            title="Download official Passage Plan as PDF"
          >
            <Download size={12} />
            <span>PDF</span>
          </button>

          <button
            type="button"
            className="btn-route-header-default"
            onClick={handleResetDefaults}
            title="Reset route to Cochin -> Colombo default"
          >
            <RotateCcw size={12} />
            <span>Default</span>
          </button>
        </div>
      </div>

      {/* Floating Action Feedback Toast */}
      {downloadToast && (
        <div className="route-action-toast">
          <Download size={14} className="toast-icon" />
          <span>{downloadToast}</span>
        </div>
      )}

      {/* Active Broadcast Beacon Banner in Route Panel */}
      {sosDistressResult && (
        <div
          onClick={() => setShowSosModal(true)}
          style={{
            margin: '0 0 12px 0',
            padding: '10px 14px',
            background: '#fef2f2',
            border: '1px solid #fca5a5',
            borderRadius: '10px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            cursor: 'pointer',
            gap: '10px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <LifeBuoy size={16} style={{ color: '#dc2626', flexShrink: 0 }} />
            <div>
              <div style={{ fontSize: '12px', fontWeight: '700', color: '#991b1b' }}>
                SOS Distress Signal Active
              </div>
              <div style={{ fontSize: '11px', color: '#b91c1c' }}>
                Ref: {sosDistressResult.dispatch_token} · MRCC ETA ~{sosDistressResult.sar_response_eta_minutes} min
              </div>
            </div>
          </div>
          <span style={{ fontSize: '11px', color: '#ffffff', background: '#dc2626', padding: '5px 10px', borderRadius: '6px', fontWeight: '600', whiteSpace: 'nowrap' }}>
            View Beacon
          </span>
        </div>
      )}

      {/* Clean Maritime GMDSS SOS Emergency Modal */}
      {showSosModal && (
        <div
          onClick={() => setShowSosModal(false)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.58)',
            backdropFilter: 'blur(4px)',
            zIndex: 10000,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px',
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#ffffff',
              border: '1px solid #cbd5e1',
              borderRadius: '14px',
              maxWidth: '620px',
              width: '100%',
              maxHeight: '88vh',
              overflowY: 'auto',
              boxShadow: '0 24px 48px rgba(15, 23, 42, 0.24)',
              color: '#0f172a',
            }}
          >
            {/* Clean Modal Header */}
            <div
              style={{
                padding: '16px 20px',
                background: '#fef2f2',
                borderBottom: '1px solid #fecaca',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '12px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '11px' }}>
                <div
                  style={{
                    width: '36px',
                    height: '36px',
                    borderRadius: '10px',
                    background: '#dc2626',
                    color: '#ffffff',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    flexShrink: 0,
                  }}
                >
                  <LifeBuoy size={19} />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: '15.5px', fontWeight: '700', color: '#7f1d1d' }}>
                    Maritime SOS &amp; GMDSS Distress Dispatch
                  </h3>
                  <div style={{ fontSize: '11.5px', color: '#991b1b', marginTop: '2px' }}>
                    Indian Coast Guard MRCC · VHF Ch 16 (156.800 MHz) · DSC Ch 70
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowSosModal(false)}
                title="Close"
                style={{
                  background: '#ffffff',
                  border: '1px solid #fecaca',
                  color: '#991b1b',
                  borderRadius: '8px',
                  width: '30px',
                  height: '30px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                }}
              >
                <X size={15} />
              </button>
            </div>

            <div style={{ padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {/* Vessel Coordinates & Registration Strip */}
              <div
                style={{
                  background: '#f8fafc',
                  padding: '10px 14px',
                  borderRadius: '10px',
                  border: '1px solid #e2e8f0',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  flexWrap: 'wrap',
                  gap: '10px',
                  fontSize: '12px',
                }}
              >
                <div>
                  <div style={{ fontSize: '10.5px', color: '#64748b', fontWeight: '600', textTransform: 'uppercase' }}>
                    Distress Fix
                  </div>
                  <div style={{ fontWeight: '700', color: '#0369a1', marginTop: '2px' }}>
                    {originCoords.lat.toFixed(4)}°N, {originCoords.lon.toFixed(4)}°E{' '}
                    <span style={{ color: '#475569', fontWeight: '500' }}>
                      ({originCoords.name})
                    </span>
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <label style={{ fontSize: '11px', color: '#64748b', fontWeight: '600' }}>Vessel ID:</label>
                  <input
                    type="text"
                    value={sosVesselId}
                    onChange={(e) => setSosVesselId(e.target.value)}
                    style={{
                      width: '132px',
                      padding: '5px 8px',
                      fontSize: '11.5px',
                      fontWeight: '600',
                      background: '#ffffff',
                      border: '1px solid #cbd5e1',
                      borderRadius: '6px',
                      color: '#0f172a',
                    }}
                  />
                </div>
              </div>

              {sosDistressResult ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {/* Confirmed Dispatch Card */}
                  <div
                    style={{
                      background: '#fef2f2',
                      border: '1px solid #fca5a5',
                      borderRadius: '10px',
                      padding: '13px 15px',
                    }}
                  >
                    <div style={{ fontSize: '13.5px', fontWeight: '700', color: '#991b1b' }}>
                      Mayday Distress Signal Logged &amp; Routed
                    </div>
                    <div style={{ fontSize: '12px', color: '#7f1d1d', marginTop: '4px' }}>
                      Dispatch Token: <strong>{sosDistressResult.dispatch_token}</strong> · Recipient:{' '}
                      <strong>{sosDistressResult.target_recipient}</strong> · Estimated SAR ETA:{' '}
                      <strong>~{sosDistressResult.sar_response_eta_minutes} min</strong>
                    </div>
                  </div>

                  {/* VHF Ch 16 Voice Script */}
                  <div
                    style={{
                      background: '#f8fafc',
                      border: '1px solid #bae6fd',
                      borderRadius: '10px',
                      padding: '13px 15px',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#0369a1', fontWeight: '700', fontSize: '12px' }}>
                        <Radio size={14} />
                        <span>IMO Standard VHF Ch 16 Mayday Script</span>
                      </div>
                      <button
                        type="button"
                        onClick={handleCopyVoiceScript}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '4px 10px',
                          fontSize: '11px',
                          fontWeight: '600',
                          background: copiedVoiceScript ? '#ecfdf5' : '#ffffff',
                          color: copiedVoiceScript ? '#047857' : '#334155',
                          border: `1px solid ${copiedVoiceScript ? '#a7f3d0' : '#cbd5e1'}`,
                          borderRadius: '6px',
                          cursor: 'pointer',
                        }}
                      >
                        {copiedVoiceScript ? <Check size={12} /> : <Copy size={12} />}
                        <span>{copiedVoiceScript ? 'Copied' : 'Copy Script'}</span>
                      </button>
                    </div>

                    <pre
                      style={{
                        margin: 0,
                        padding: '10px 12px',
                        background: '#ffffff',
                        borderRadius: '8px',
                        fontSize: '11.5px',
                        lineHeight: '1.55',
                        color: '#0f172a',
                        fontFamily: 'var(--font-mono)',
                        whiteSpace: 'pre-wrap',
                        border: '1px solid #e2e8f0',
                      }}
                    >
                      {sosDistressResult.voice_mayday_script}
                    </pre>
                  </div>

                  {/* Safety Instructions */}
                  {Array.isArray(sosDistressResult.instructions) && sosDistressResult.instructions.length > 0 && (
                    <div style={{ background: '#f8fafc', borderRadius: '10px', padding: '12px 14px', border: '1px solid #e2e8f0', fontSize: '12px' }}>
                      <div style={{ fontWeight: '700', color: '#0f172a', marginBottom: '6px' }}>Immediate Crew Actions</div>
                      <ul style={{ margin: 0, paddingLeft: '18px', color: '#475569', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        {sosDistressResult.instructions.map((inst, idx) => (
                          <li key={idx}>{inst}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Footer Actions: Download Receipt + Stand Down */}
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={() =>
                        exportSOSReceiptPDF(sosDistressResult, {
                          vessel_id: `${sosVesselId} (ORCA-INDIA)`,
                          coordinates: `${originCoords.lat.toFixed(4)}°N, ${originCoords.lon.toFixed(4)}°E (${originCoords.name})`,
                          pob: `${sosCrewCount} Crew`,
                        })
                      }
                      style={{
                        flex: 1,
                        padding: '10px 12px',
                        background: '#0284c7',
                        color: '#ffffff',
                        border: 'none',
                        borderRadius: '8px',
                        fontWeight: '600',
                        fontSize: '12.5px',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                      }}
                    >
                      <Download size={14} />
                      <span>Download SOS Receipt PDF</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleCancelSOS}
                      style={{
                        flex: 1,
                        padding: '10px 12px',
                        background: '#f1f5f9',
                        color: '#334155',
                        border: '1px solid #cbd5e1',
                        borderRadius: '8px',
                        fontWeight: '600',
                        fontSize: '12.5px',
                        cursor: 'pointer',
                      }}
                    >
                      Stand Down / Cancel Alert
                    </button>
                  </div>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                  {/* Nearest Real Maritime Responders */}
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px' }}>
                    <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '12px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#047857', fontSize: '11.5px', fontWeight: '700', marginBottom: '5px' }}>
                        <Anchor size={14} />
                        <span>Nearest Harbour</span>
                      </div>
                      <div style={{ fontSize: '13px', fontWeight: '700', color: '#0f172a' }}>
                        {nearestContacts?.nearest_port?.name || 'Locating harbour...'}
                      </div>
                      <div style={{ fontSize: '11.5px', color: '#475569', marginTop: '3px' }}>
                        {nearestContacts?.nearest_port?.distance_nm != null
                          ? `${nearestContacts.nearest_port.distance_nm} NM (${nearestContacts.nearest_port.bearing_degrees}° ${nearestContacts.nearest_port.bearing_cardinal})`
                          : 'Calculating distance...'}
                      </div>
                      <div style={{ fontSize: '11px', color: '#64748b', marginTop: '3px' }}>
                        {nearestContacts?.nearest_port?.vhf_channel || 'VHF Ch 12 / Ch 16'}
                      </div>
                    </div>

                    <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '12px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#dc2626', fontSize: '11.5px', fontWeight: '700', marginBottom: '5px' }}>
                        <ShieldAlert size={14} />
                        <span>Assigned Coast Guard MRCC</span>
                      </div>
                      <div style={{ fontSize: '13px', fontWeight: '700', color: '#0f172a' }}>
                        {nearestContacts?.nearest_mrcc?.name || 'Locating MRCC...'}
                      </div>
                      <div style={{ fontSize: '11.5px', color: '#475569', marginTop: '3px' }}>
                        Range: {nearestContacts?.nearest_mrcc?.distance_nm != null ? `${nearestContacts.nearest_mrcc.distance_nm} NM` : '—'} · SAR Toll-Free: 1554
                      </div>
                      <div style={{ fontSize: '11px', color: '#64748b', marginTop: '3px' }}>
                        {nearestContacts?.nearest_mrcc?.contact_phone || 'VHF Ch 16 / DSC Ch 70'}
                      </div>
                    </div>
                  </div>

                  {/* Recipient Selector */}
                  <div>
                    <label style={{ color: '#475569', fontSize: '11px', fontWeight: '700', display: 'block', marginBottom: '6px', textTransform: 'uppercase' }}>
                      Alert Recipient
                    </label>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
                      {[
                        { id: 'ALL_STATIONS', label: 'All Stations', desc: 'Port + Coast Guard MRCC' },
                        { id: 'NEAREST_PORT', label: 'Nearest Port', desc: 'Harbour Control Ch 12/16' },
                        { id: 'MRCC', label: 'Coast Guard MRCC', desc: 'National SAR Center' },
                      ].map((opt) => {
                        const selected = sosTargetRecipient === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setSosTargetRecipient(opt.id)}
                            style={{
                              padding: '8px 10px',
                              background: selected ? '#fef2f2' : '#ffffff',
                              border: selected ? '1.5px solid #dc2626' : '1px solid #cbd5e1',
                              borderRadius: '8px',
                              color: selected ? '#991b1b' : '#0f172a',
                              cursor: 'pointer',
                              textAlign: 'left',
                            }}
                          >
                            <div style={{ fontSize: '12px', fontWeight: '700' }}>{opt.label}</div>
                            <div style={{ fontSize: '10.5px', color: selected ? '#b91c1c' : '#64748b', marginTop: '1px' }}>{opt.desc}</div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Nature of Distress & Persons on Board */}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 140px', gap: '10px', fontSize: '12px' }}>
                    <div>
                      <label style={{ color: '#475569', fontSize: '11px', fontWeight: '700', display: 'block', marginBottom: '4px', textTransform: 'uppercase' }}>
                        Nature of Distress
                      </label>
                      <select
                        value={sosDistressType}
                        onChange={(e) => setSosDistressType(e.target.value)}
                        style={{
                          width: '100%',
                          padding: '8px 10px',
                          background: '#ffffff',
                          border: '1px solid #cbd5e1',
                          borderRadius: '8px',
                          color: '#0f172a',
                          fontSize: '12.5px',
                        }}
                      >
                        <option value="ENGINE_FAILURE_DRIFT">Engine Failure &amp; Leeway Drift</option>
                        <option value="HULL_BREACH_FLOODING">Hull Breach / Taking Water</option>
                        <option value="FIRE_EXPLOSION">Fire / Explosion On Board</option>
                        <option value="MEDICAL_EMERGENCY">Medical Emergency At Sea</option>
                        <option value="MAN_OVERBOARD">Man Overboard (MOB)</option>
                        <option value="CAPSIZED_VESSEL">Vessel Listing / Capsized</option>
                      </select>
                    </div>

                    <div>
                      <label style={{ color: '#475569', fontSize: '11px', fontWeight: '700', display: 'block', marginBottom: '4px', textTransform: 'uppercase' }}>
                        Crew (POB)
                      </label>
                      <input
                        type="number"
                        min="1"
                        max="200"
                        value={sosCrewCount}
                        onChange={(e) => setSosCrewCount(parseInt(e.target.value, 10) || 4)}
                        style={{
                          width: '100%',
                          padding: '8px 10px',
                          background: '#ffffff',
                          border: '1px solid #cbd5e1',
                          borderRadius: '8px',
                          color: '#0f172a',
                          fontSize: '12.5px',
                        }}
                      />
                    </div>
                  </div>

                  {/* Clean Transmit Button */}
                  <button
                    type="button"
                    disabled={isDispatchingSos}
                    onClick={handleBroadcastSOS}
                    style={{
                      marginTop: '4px',
                      padding: '12px 16px',
                      background: '#dc2626',
                      color: '#ffffff',
                      border: 'none',
                      borderRadius: '9px',
                      fontWeight: '700',
                      fontSize: '13px',
                      cursor: isDispatchingSos ? 'not-allowed' : 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: '8px',
                      opacity: isDispatchingSos ? 0.75 : 1,
                    }}
                  >
                    <LifeBuoy size={16} />
                    <span>{isDispatchingSos ? 'Transmitting GMDSS Beacon...' : 'Broadcast Mayday Distress Signal'}</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Live Vessel Location Environmental Telemetry Card */}
      <div className="ship-live-telemetry-card">
        <div className="telemetry-card-title-row">
          <div className="title-with-dot">
            <span className="live-pulse-dot" />
            <span className="t-card-title">LIVE SHIP POSITION DATASET</span>
          </div>
          <span className="t-card-coords">
            Latitude: {originCoords.lat.toFixed(4)}°, Longitude: {originCoords.lon.toFixed(4)}°
          </span>
        </div>

        <div className="live-telemetry-pills-row">
          <div className="live-t-pill">
            <span className="pill-lbl">WIND</span>
            <span className="pill-val">
              {shipWind != null ? `${shipWind} kt${shipWindDir != null ? ` · ${Math.round(shipWindDir)}°` : ''}` : '—'}
            </span>
          </div>
          <div className="live-t-pill">
            <span className="pill-lbl">SWELL</span>
            <span className="pill-val">{shipWave != null ? `${shipWave} m` : '—'}</span>
          </div>
          <div className="live-t-pill">
            <span className="pill-lbl">SST</span>
            <span className="pill-val">{shipSST != null ? `${shipSST} °C` : '—'}</span>
          </div>
          <div className={`live-t-pill ${shipWave != null && shipWave >= 2.5 ? 'warn' : 'safe'}`}>
            <span className="pill-lbl">SEA STATE</span>
            <span className="pill-val">{seaStateLabel}</span>
          </div>
        </div>
      </div>

      {/* Google Maps Style Route Card (Unified Search, Map Picker, and Swap) */}
      <div className="google-maps-route-card">
        {/* Departure Row (A) */}
        <div className="route-card-endpoint-row origin">
          <div className="endpoint-pin-badge origin" title="Departure Point (A)">
            <span>A</span>
          </div>
          <div className="endpoint-input-container">
            <input
              type="text"
              className="endpoint-search-input"
              placeholder="Enter departure port, city, or coordinates..."
              value={originQuery}
              onChange={(e) => {
                setOriginQuery(e.target.value);
                setShowOriginDropdown(true);
              }}
              onFocus={() => setShowOriginDropdown(true)}
              onBlur={handleOriginBlur}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleOriginBlur();
              }}
            />
            {originQuery && (
              <button
                type="button"
                className="btn-clear-endpoint"
                onClick={() => {
                  setOriginQuery('');
                  setShowOriginDropdown(false);
                }}
                title="Clear departure"
              >
                <X size={13} />
              </button>
            )}
          </div>

          <div className="endpoint-actions-bar">
            {/* Quick GPS button */}
            <button
              type="button"
              className="btn-endpoint-action gps"
              onClick={handleDetectGPS}
              title="Use Device Live GPS Position"
            >
              <Crosshair size={14} />
            </button>
            {/* Pick on Map button */}
            <button
              type="button"
              className={`btn-endpoint-action pick-map ${pickingMode === 'origin' ? 'active-picking' : ''}`}
              onClick={() => {
                if (onStartPickOnMap) onStartPickOnMap('origin');
              }}
              title="Click on the ocean/map to set Departure (Google Maps style)"
            >
              <MapPin size={14} />
              <span className="pick-btn-label">Map</span>
            </button>
          </div>
        </div>

        {/* Autocomplete Suggestions for Departure */}
        {showOriginDropdown && originSuggestions.length > 0 && (
          <div className="endpoint-autocomplete-dropdown">
            <div className="autocomplete-header">COMMERCIAL PORTS &amp; FISHING HARBOURS</div>
            {originSuggestions.map((port) => (
              <div
                key={port.id}
                className="autocomplete-item"
                onMouseDown={() => handleSelectOriginPort(port)}
              >
                <MapPin size={13} className="item-pin-icon" />
                <div className="item-meta">
                  <span className="item-name">{port.name}</span>
                  <span className="item-sub">
                    {port.category || 'Port'} · {port.state} · {port.lat.toFixed(4)}°N, {port.lon.toFixed(4)}°E
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Middle Connector with Add Stop + Circular Swap Button */}
        <div className="route-endpoints-divider">
          <div className="connector-trail">
            <span className="trail-dot" />
            <span className="trail-dot" />
            <span className="trail-dot" />
          </div>
          <button
            type="button"
            className="btn-add-route-stop"
            onClick={handleAddStop}
            title="Add intermediate port or random ocean stop"
          >
            <Plus size={12} />
            <span>Add Stop</span>
          </button>
          <button
            type="button"
            className="btn-swap-endpoints"
            onClick={handleSwapEndpoints}
            title="Reverse Route (Swap Departure, stops & Destination)"
          >
            <ArrowUpDown size={14} />
          </button>
          <div className="connector-rule" />
        </div>

        {/* Intermediate Multi-Stop Waypoint Rows */}
        {stops.map((st, idx) => {
          const stopSuggestions = st.showDropdown ? getStopSuggestions(st.query) : [];
          return (
            <React.Fragment key={st.id}>
              <div className="route-card-endpoint-row route-stop-row">
                <div className="endpoint-pin-badge stop-badge" title={`Intermediate Stop ${idx + 1}`}>
                  <span>{idx + 1}</span>
                </div>
                <div className="endpoint-input-container">
                  <input
                    type="text"
                    className="endpoint-search-input"
                    placeholder={`Stop ${idx + 1}: port, harbour, or pick on map...`}
                    value={st.query}
                    onChange={(e) => {
                      const val = e.target.value;
                      setStops((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, query: val, showDropdown: true } : x))
                      );
                    }}
                    onFocus={() =>
                      setStops((prev) => prev.map((x, i) => (i === idx ? { ...x, showDropdown: true } : x)))
                    }
                    onBlur={() => handleStopBlur(idx)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleStopBlur(idx);
                    }}
                  />
                  {st.query && (
                    <button
                      type="button"
                      className="btn-clear-endpoint"
                      onClick={() => handleRemoveStop(idx)}
                      title={`Remove stop ${idx + 1}`}
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>

                <div className="endpoint-actions-bar">
                  <button
                    type="button"
                    className={`btn-endpoint-action pick-map ${pickingMode === `stop-${idx}` ? 'active-picking' : ''}`}
                    onClick={() => {
                      if (onStartPickOnMap) onStartPickOnMap(`stop-${idx}`);
                    }}
                    title={`Click anywhere on ocean/map to place Stop ${idx + 1}`}
                  >
                    <MapPin size={14} />
                    <span className="pick-btn-label">Map</span>
                  </button>
                  {!st.query && (
                    <button
                      type="button"
                      className="btn-endpoint-action"
                      onClick={() => handleRemoveStop(idx)}
                      title={`Remove Stop ${idx + 1}`}
                    >
                      <X size={13} />
                    </button>
                  )}
                </div>
              </div>

              {st.showDropdown && stopSuggestions.length > 0 && (
                <div className="endpoint-autocomplete-dropdown">
                  <div className="autocomplete-header">STOP {idx + 1}: PORTS, HARBOURS OR CLICK MAP</div>
                  {stopSuggestions.map((port) => (
                    <div
                      key={port.id}
                      className="autocomplete-item"
                      onMouseDown={() => handleSelectStopPort(idx, port)}
                    >
                      <MapPin size={13} className="item-pin-icon" />
                      <div className="item-meta">
                        <span className="item-name">{port.name}</span>
                        <span className="item-sub">
                          {port.category || 'Port'} · {port.state} · {port.lat.toFixed(4)}°N, {port.lon.toFixed(4)}°E
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </React.Fragment>
          );
        })}

        {/* Destination Row (B) */}
        <div className="route-card-endpoint-row destination">
          <div className="endpoint-pin-badge destination" title="Destination Point (B)">
            <span>B</span>
          </div>
          <div className="endpoint-input-container">
            <input
              type="text"
              className="endpoint-search-input"
              placeholder="Enter destination port, harbor, or coordinates..."
              value={destQuery}
              onChange={(e) => {
                setDestQuery(e.target.value);
                setShowDestDropdown(true);
              }}
              onFocus={() => setShowDestDropdown(true)}
              onBlur={handleDestBlur}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleDestBlur();
              }}
            />
            {destQuery && (
              <button
                type="button"
                className="btn-clear-endpoint"
                onClick={() => {
                  setDestQuery('');
                  setShowDestDropdown(false);
                }}
                title="Clear destination"
              >
                <X size={13} />
              </button>
            )}
          </div>

          <div className="endpoint-actions-bar">
            {/* Pick on Map button */}
            <button
              type="button"
              className={`btn-endpoint-action pick-map ${pickingMode === 'destination' ? 'active-picking' : ''}`}
              onClick={() => {
                if (onStartPickOnMap) onStartPickOnMap('destination');
              }}
              title="Click on the ocean/map to set Destination (Google Maps style)"
            >
              <MapPin size={14} />
              <span className="pick-btn-label">Map</span>
            </button>
          </div>
        </div>

        {/* Autocomplete Suggestions for Destination */}
        {showDestDropdown && destSuggestions.length > 0 && (
          <div className="endpoint-autocomplete-dropdown">
            <div className="autocomplete-header">COMMERCIAL PORTS &amp; FISHING HARBOURS</div>
            {destSuggestions.map((port) => (
              <div
                key={port.id}
                className="autocomplete-item"
                onMouseDown={() => handleSelectDestPort(port)}
              >
                <MapPin size={13} className="item-pin-icon" />
                <div className="item-meta">
                  <span className="item-name">{port.name}</span>
                  <span className="item-sub">
                    {port.category || 'Port'} · {port.state} · {port.lat.toFixed(4)}°N, {port.lon.toFixed(4)}°E
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Vessel Parameters Row & Optimize Action Button */}
        <div className="vessel-params-row">
          <div className="form-group">
            <label className="form-label">VESSEL SPEED (KT)</label>
            <input
              type="number"
              min="4"
              max="30"
              step="0.5"
              value={cruisingSpeed}
              onChange={(e) => setCruisingSpeed(parseFloat(e.target.value) || 12)}
              className="number-input"
            />
          </div>
          <div className="form-group">
            <label className="form-label">MAX DRAFT (M)</label>
            <input
              type="number"
              min="1.5"
              max="15.0"
              step="0.1"
              value={vesselDraft}
              onChange={(e) => setVesselDraft(parseFloat(e.target.value) || 4)}
              className="number-input"
            />
          </div>
          <div className="form-group action-group">
            <button
              type="button"
              className="btn-optimize-run"
              onClick={() => executeRouteCalculation(originCoords, destCoords)}
              disabled={isOptimizing}
            >
              <Navigation size={15} />
              <span>{isOptimizing ? 'Calculating...' : 'Recalculate'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Live Compass Steering HUD */}
      {nextWaypoint && (
        <div className="compass-steering-card">
          <div className="compass-visual-wrap">
            <div
              className="compass-rose-disc"
              style={{ transform: `rotate(-${Math.round(nextWaypoint.bearing_deg ?? nextWaypoint.bearing_degrees ?? 0)}deg)` }}
            >
              <div className="compass-cardinal n">N</div>
              <div className="compass-cardinal e">E</div>
              <div className="compass-cardinal s">S</div>
              <div className="compass-cardinal w">W</div>
              <div className="compass-needle-arrow" />
            </div>
          </div>

          <div className="steering-intel-details">
            <div className="steering-headline">
              <span className="bearing-pill">
                BEARING: {Math.round(nextWaypoint.bearing_deg ?? nextWaypoint.bearing_degrees ?? 0)}° True
              </span>
              <span className="distance-pill">
                LEG: {nextWaypoint.segment_distance_nm ?? nextWaypoint.leg_distance_nm ?? 0} NM
              </span>
            </div>
            <p className="steering-command-text">
              {nextWaypoint.steer_instruction || `Steer ${Math.round(nextWaypoint.bearing_deg ?? nextWaypoint.bearing_degrees ?? 0)}° ${nextWaypoint.bearing_cardinal || ''}`}
            </p>
            <div className="steering-sub-tags">
              <span>Draft Checked: {vesselDraft}m (Offshore TSS / Shoal Bypass)</span>
              <span>•</span>
              <span>Clearance: {nextWaypoint.hazard_proximity_km ?? '—'} km to nearest restricted zone</span>
            </div>
          </div>
        </div>
      )}

      {/* Route Comparison Selector */}
      {routes && routes.length > 0 && (
        <div className="route-comparison-section">
          <div className="comparison-tabs">
            {routes.map((r, idx) => {
              const isRecommended = (r.recommendation_verdict || '').startsWith('RECOMMENDED');
              const isSelected = activeRouteIndex === idx;
              return (
                <button
                  key={idx}
                  type="button"
                  className={`route-tab-card ${isSelected ? 'active' : ''} ${isRecommended ? 'recommended' : ''}`}
                  onClick={() => {
                    setActiveRouteIndex(idx);
                    if (onFocusRoute) onFocusRoute(r);
                  }}
                >
                  <div className="tab-card-top">
                    <span className="route-name-badge">
                      {idx === 0 ? 'Route Alpha (Direct)' : 'Route Bravo (Offshore Bypass)'}
                    </span>
                    {isRecommended && <span className="rec-pill">Recommended</span>}
                  </div>
                  <div className="route-metrics-row">
                    <span><strong>{r.total_distance_nm}</strong> NM</span>
                    <span><strong>{r.estimated_duration_hours}</strong>h</span>
                    <span>Safety: <strong>{r.safety_score}/100</strong></span>
                    {r.fuel_estimate_liters != null && (
                      <span><strong>{r.fuel_estimate_liters}</strong>L</span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Waypoint Sequence Table */}
          {currentRoute && currentRoute.waypoints && (
            <div className="waypoints-timeline-card">
              <h4 className="card-title">Waypoints &amp; Steering Trajectory</h4>
              <div className="waypoints-list">
                {currentRoute.waypoints.map((wp, i) => {
                  const wpBearing = wp.bearing_deg ?? wp.bearing_degrees;
                  return (
                    <div key={i} className="waypoint-row-item">
                      <div className="wp-order-col">
                        <div className="wp-dot" />
                        {i < currentRoute.waypoints.length - 1 && <div className="wp-line" />}
                      </div>
                      <div className="wp-content-col">
                        <div className="wp-title-row">
                          <strong className="wp-name">WP {i + 1}: {wp.name}</strong>
                          <span className="wp-coords">
                            Latitude: {wp.latitude.toFixed(4)}°, Longitude: {wp.longitude.toFixed(4)}°
                          </span>
                        </div>
                        {wp.steer_instruction && (
                          <p className="wp-steer-desc">🧭 {wp.steer_instruction}</p>
                        )}
                        <div className="wp-meta-row">
                          <span>Leg: {wp.segment_distance_nm ?? wp.leg_distance_nm ?? 0} NM</span>
                          {wpBearing != null && (
                            <span>Bearing: {Math.round(wpBearing)}° True</span>
                          )}
                          {wp.eta_hours != null && (
                            <span>ETA: +{wp.eta_hours}h</span>
                          )}
                          <span>Wave: {wp.wave_height_m}m · Wind: {wp.wind_speed_kts} kts</span>
                          <span style={{ color: wp.is_safe ? '#059669' : '#d97706', fontWeight: 600 }}>
                            {wp.is_safe ? 'Safe Passage' : 'Rough Sea Caution'}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
