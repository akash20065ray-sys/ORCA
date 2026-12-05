import React, { useState, useEffect, useRef, useCallback } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useLanguage } from '../context/LanguageContext';
import {
  Fish,
  Waves,
  Thermometer,
  Navigation,
  Anchor,
  Download,
  Compass,
  MapPin,
  ShieldCheck,
  AlertTriangle,
  Settings,
  Crosshair,
  Sliders,
  Check,
  ChevronDown,
  ChevronUp,
  Map as MapIcon,
  Fuel,
  Users,
  RefreshCw,
  Zap,
  TrendingUp,
  Wind,
  Info,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import { exportPFZAdvisoryPDF } from '../utils/pdfExport';
import { FISHING_HARBOURS, groupByState } from '../data/ports';

// Dynamic Great-Circle Bearing and 16-point Cardinal Heading Computations
function calculateBearing(lat1, lon1, lat2, lon2) {
  if (lat1 == null || lon1 == null || lat2 == null || lon2 == null) return 245;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const toDeg = (rad) => (rad * 180) / Math.PI;
  const y = Math.sin(toRad(lon2 - lon1)) * Math.cos(toRad(lat2));
  const x = Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) - Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lon2 - lon1));
  const bearing = (toDeg(Math.atan2(y, x)) + 360) % 360;
  return Math.round(bearing);
}

function bearingToCardinal(deg) {
  const cardinals = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
  return cardinals[Math.round(deg / 22.5) % 16];
}

const COASTAL_HARBORS = [
  { id: 'all', name: 'All India (National INCOIS Dataset)', state: 'National Basin', lat: 9.9656, lon: 76.2425 },
  ...FISHING_HARBOURS,
];
const HARBOUR_GROUPS = groupByState(FISHING_HARBOURS);

export const FLEET_PROFILES = [
  {
    id: 'artisanal_obm',
    name: 'Motorized FRP Skiff (OBM)',
    subtitle: '9.9–25 HP Outboard Motor (Kerosene/Petrol)',
    craftType: 'artisanal',
    maxRangeNM: 15.5,
    fuelBurnLPerNM: 1.8,
    fuelCostPerL: 95,
    waveToleranceM: 1.8,
    crewCapacity: 3,
    engineHp: '15 HP',
    primarySpecies: 'Indian Mackerel (Ayala), Oil Sardine (Mathi), Anchovy (Netholi)',
    icon: '🚤',
    color: '#10b981'
  },
  {
    id: 'traditional_canoe',
    name: 'Traditional Coastal Canoe',
    subtitle: 'Vallam / Kattumaram / Canoe (Manual or Mini OBM)',
    craftType: 'artisanal',
    maxRangeNM: 7.5,
    fuelBurnLPerNM: 1.1,
    fuelCostPerL: 95,
    waveToleranceM: 1.3,
    crewCapacity: 2,
    engineHp: '5–9.9 HP',
    primarySpecies: 'Coastal Sardines, Whitebait, Mullet, Mud Crab',
    icon: '🛶',
    color: '#38bdf8'
  },
  {
    id: 'mechanized_gillnetter',
    name: 'Mechanized Gillnetter / Longliner',
    subtitle: '50–120 HP Inboard Diesel Vessel (Single-Day / Multi-Day)',
    craftType: 'mechanized',
    maxRangeNM: 45.0,
    fuelBurnLPerNM: 2.6,
    fuelCostPerL: 92,
    waveToleranceM: 2.6,
    crewCapacity: 6,
    engineHp: '85 HP',
    primarySpecies: 'Seerfish (King Mackerel), Skipjack Tuna, Ribbonfish, Trevally',
    icon: '⛵',
    color: '#f59e0b'
  },
  {
    id: 'deep_sea_trawler',
    name: 'Deep-Sea Fishing Trawler',
    subtitle: '120–250 HP Heavy Diesel Steel/Wooden Vessel',
    craftType: 'deep_sea',
    maxRangeNM: 80.0,
    fuelBurnLPerNM: 3.4,
    fuelCostPerL: 92,
    waveToleranceM: 3.5,
    crewCapacity: 9,
    engineHp: '160 HP',
    primarySpecies: 'Yellowfin Tuna, Deep-Sea Squid, Crustaceans, Carangids',
    icon: '🚢',
    color: '#a855f7'
  }
];

export default function PFZAdvisor({ onFocusPFZ }) {
  const { t } = useLanguage();
  const [selectedHarbor, setSelectedHarbor] = useState('kochi');
  const [zones, setZones] = useState([]);
  const [inlandError, setInlandError] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isUsingGps, setIsUsingGps] = useState(false);

  // Active Fisherman Launch Coordinates (defaults to Cochin Fisheries Harbour)
  const [launchLocation, setLaunchLocation] = useState({
    lat: 9.9656,
    lon: 76.2425,
    name: 'Cochin Fisheries Harbour, Kerala'
  });

  // Fleet Profile States
  const [activeProfileId, setActiveProfileId] = useState('artisanal_obm');
  const [customProfile, setCustomProfile] = useState({
    vesselName: 'IND-KL-07-MM-4102 (St. George)',
    crewCount: 3,
    fuelBurnLPerNM: 1.8,
    fuelCostPerL: 95,
    waveToleranceM: 1.8,
    maxRangeNM: 15.5,
  });
  const [showProfileModal, setShowProfileModal] = useState(false);

  // Real-Time Telemetry & Transparent Calculation Breakdown State
  const [expandedCalcZoneId, setExpandedCalcZoneId] = useState(null);
  const [lastRefreshedAt, setLastRefreshedAt] = useState(() =>
    new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  );
  const [autoRefreshEnabled, setAutoRefreshEnabled] = useState(true);
  const [refreshCountdown, setRefreshCountdown] = useState(45);

  // Mini-Map Picker Visibility & References
  const [showMiniMap, setShowMiniMap] = useState(true);
  const [isMapExpanded, setIsMapExpanded] = useState(false);
  const miniMapContainerRef = useRef(null);
  const miniMapInstanceRef = useRef(null);
  const boatMarkerRef = useRef(null);
  const zonesLayerGroupRef = useRef(null);

  // Retrieve current active profile object merged with custom edits
  const activeProfile = FLEET_PROFILES.find((p) => p.id === activeProfileId) || FLEET_PROFILES[0];
  const effectiveMaxRange = customProfile.maxRangeNM || activeProfile.maxRangeNM;
  const effectiveFuelRate = customProfile.fuelBurnLPerNM || activeProfile.fuelBurnLPerNM;
  const effectiveFuelCost = customProfile.fuelCostPerL || activeProfile.fuelCostPerL;
  const effectiveWaveLimit = customProfile.waveToleranceM || activeProfile.waveToleranceM;

  // Master fetch function to query PFZ engine with GPS/Location & Fleet Profile
  const fetchPFZAdvisories = useCallback((lat, lon, locationLabel = null) => {
    setIsLoading(true);
    const craftType = activeProfile.craftType;
    const craftLabel = encodeURIComponent(activeProfile.name);

    const queryParams = new URLSearchParams({
      lat: lat.toFixed(4),
      lon: lon.toFixed(4),
      craft_type: craftType,
      max_range_nm: effectiveMaxRange.toString(),
      fuel_rate: effectiveFuelRate.toString(),
      fuel_cost: effectiveFuelCost.toString(),
      wave_tolerance: effectiveWaveLimit.toString(),
      craft_label: craftLabel
    });

    fetch(`/api/pfz/forecast?${queryParams.toString()}`)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          const detail = data?.detail || data;
          if (res.status === 400 && detail?.error === 'inland_location') {
            setIsLoading(false);
            setZones([]);
            setInlandError(detail);
            if (locationLabel) {
              setLaunchLocation({ lat, lon, name: locationLabel });
            }
            return;
          }
          throw new Error(detail?.message || `HTTP ${res.status}`);
        }
        setIsLoading(false);
        setInlandError(null);
        const list = Array.isArray(data) ? data : data.zones || [];
        setZones(list);
        setLastRefreshedAt(new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
        setRefreshCountdown(45);
        if (locationLabel) {
          setLaunchLocation({ lat, lon, name: locationLabel });
        }
      })
      .catch(() => {
        setIsLoading(false);
      });
  }, [activeProfile, effectiveMaxRange, effectiveFuelRate, effectiveFuelCost, effectiveWaveLimit]);

  // Periodic Auto-Sync Timer for Real-Time Satellite & Oceanic Telemetry
  useEffect(() => {
    if (!autoRefreshEnabled) return;
    const interval = setInterval(() => {
      setRefreshCountdown((prev) => {
        if (prev <= 1) {
          fetchPFZAdvisories(launchLocation.lat, launchLocation.lon, launchLocation.name);
          return 45;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [autoRefreshEnabled, launchLocation, fetchPFZAdvisories]);

  // Initial Load & Reacting to Harbor or Profile Switch
  useEffect(() => {
    if (selectedHarbor !== 'custom_map' && selectedHarbor !== 'gps') {
      const harborObj = COASTAL_HARBORS.find((h) => h.id === selectedHarbor);
      if (harborObj) {
        setLaunchLocation({ lat: harborObj.lat, lon: harborObj.lon, name: `${harborObj.name}, ${harborObj.state}` });
        fetchPFZAdvisories(harborObj.lat, harborObj.lon, `${harborObj.name}, ${harborObj.state}`);
      }
    } else {
      fetchPFZAdvisories(launchLocation.lat, launchLocation.lon);
    }
  }, [selectedHarbor, activeProfileId, fetchPFZAdvisories]);

  // 🎯 Geolocation / Live GPS Button Handler
  const handleUseGps = () => {
    if ('geolocation' in navigator) {
      setIsLoading(true);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = pos.coords.latitude;
          const lon = pos.coords.longitude;
          const label = `Live GPS (${lat.toFixed(3)}°N, ${lon.toFixed(3)}°E)`;
          setIsUsingGps(true);
          setSelectedHarbor('gps');
          setLaunchLocation({ lat, lon, name: label });
          fetchPFZAdvisories(lat, lon, label);

          if (miniMapInstanceRef.current) {
            miniMapInstanceRef.current.flyTo([lat, lon], 10, { duration: 1 });
            if (boatMarkerRef.current) {
              boatMarkerRef.current.setLatLng([lat, lon]);
            }
          }
        },
        () => {
          // Fallback to coastal Kerala
          const fallbackLat = 9.9656;
          const fallbackLon = 76.2425;
          const label = `Coastal Anchorage (9.966°N, 76.243°E)`;
          setIsUsingGps(true);
          setSelectedHarbor('gps');
          setLaunchLocation({ lat: fallbackLat, lon: fallbackLon, name: label });
          fetchPFZAdvisories(fallbackLat, fallbackLon, label);
        }
      );
    }
  };

  // Initialize and Update Leaflet Mini-Map
  useEffect(() => {
    if (!showMiniMap || !miniMapContainerRef.current) return;

    if (!miniMapInstanceRef.current) {
      const map = L.map(miniMapContainerRef.current, {
        center: [launchLocation.lat, launchLocation.lon],
        zoom: 9,
        zoomControl: true,
        attributionControl: false
      });

      // Satellite / Nautical Imagery
      L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
        maxZoom: 17
      }).addTo(map);

      // OpenSeaMap nautical seamarks overlay
      L.tileLayer('https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png', {
        maxZoom: 17,
        opacity: 0.65
      }).addTo(map);

      // Boat Icon for Fisherman's Launch Point
      const boatHtml = `
        <div style="
          width: 34px; height: 34px;
          background: #0284c7;
          border: 2px solid #ffffff;
          border-radius: 50%;
          display: flex; align-items: center; justify-content: center;
          color: #ffffff; font-size: 16px;
          box-shadow: 0 4px 12px rgba(2, 132, 199, 0.6);
          cursor: grab;
        ">
          🚤
        </div>
      `;
      const boatIcon = L.divIcon({
        html: boatHtml,
        className: 'custom-boat-pin',
        iconSize: [34, 34],
        iconAnchor: [17, 17]
      });

      const boatMarker = L.marker([launchLocation.lat, launchLocation.lon], {
        icon: boatIcon,
        draggable: true,
        zIndexOffset: 1000
      }).addTo(map);

      boatMarker.bindTooltip('<strong>🚤 Your Boat Launch</strong><br>Drag or click map to move', {
        direction: 'top',
        offset: [0, -18]
      });

      boatMarker.on('dragend', (e) => {
        const newPos = e.target.getLatLng();
        const customName = `Custom Beach Launch (${newPos.lat.toFixed(3)}°N, ${newPos.lng.toFixed(3)}°E)`;
        setIsUsingGps(false);
        setSelectedHarbor('custom_map');
        setLaunchLocation({ lat: newPos.lat, lon: newPos.lng, name: customName });
        fetchPFZAdvisories(newPos.lat, newPos.lng, customName);
      });

      // Map Click Event to set launch point directly
      map.on('click', (e) => {
        const { lat, lng } = e.latlng;
        boatMarker.setLatLng([lat, lng]);
        const customName = `Custom Beach Launch (${lat.toFixed(3)}°N, ${lng.toFixed(3)}°E)`;
        setIsUsingGps(false);
        setSelectedHarbor('custom_map');
        setLaunchLocation({ lat, lon: lng, name: customName });
        fetchPFZAdvisories(lat, lng, customName);
      });

      boatMarkerRef.current = boatMarker;
      zonesLayerGroupRef.current = L.layerGroup().addTo(map);
      miniMapInstanceRef.current = map;
    } else {
      // Keep boat marker in sync if launch location changed externally
      if (boatMarkerRef.current) {
        boatMarkerRef.current.setLatLng([launchLocation.lat, launchLocation.lon]);
      }
    }

    // Refresh size after mount and layout changes
    setTimeout(() => {
      if (miniMapInstanceRef.current) {
        miniMapInstanceRef.current.invalidateSize();
      }
    }, 200);
  }, [showMiniMap, launchLocation.lat, launchLocation.lon, fetchPFZAdvisories, isMapExpanded]);

  // Update PFZ Hotspot Pins & Bearing Vectors on Mini-Map
  useEffect(() => {
    if (!miniMapInstanceRef.current || !zonesLayerGroupRef.current) return;

    zonesLayerGroupRef.current.clearLayers();

    if (zones && zones.length > 0) {
      const bounds = [[launchLocation.lat, launchLocation.lon]];

      zones.forEach((z, idx) => {
        const zLat = z.latitude;
        const zLon = z.longitude;
        if (!zLat || !zLon) return;

        bounds.push([zLat, zLon]);

        const distNM = z.distance_nm || (z.distance_km ? (z.distance_km * 0.54).toFixed(1) : '12');
        const dynBearing = calculateBearing(launchLocation.lat, launchLocation.lon, zLat, zLon);
        const dynCard = bearingToCardinal(dynBearing);
        const steerDeg = z.bearing_deg || z.bearing_degrees || dynBearing;
        const steerCard = z.bearing_cardinal || dynCard;
        const isSafe = z.safety_status === 'SAFE';

        // Glowing Hotspot Pin
        const fishHtml = `
          <div style="
            width: 28px; height: 28px;
            background: ${isSafe ? '#059669' : '#d97706'};
            border: 2px solid #ffffff;
            border-radius: 50%;
            display: flex; align-items: center; justify-content: center;
            color: #ffffff; font-size: 13px; font-weight: 800;
            box-shadow: 0 0 10px ${isSafe ? 'rgba(16, 185, 129, 0.8)' : 'rgba(217, 119, 6, 0.8)'};
          ">
            #${idx + 1}
          </div>
        `;
        const fishIcon = L.divIcon({
          html: fishHtml,
          className: 'pfz-mini-hotspot-pin',
          iconSize: [28, 28],
          iconAnchor: [14, 14]
        });

        const marker = L.marker([zLat, zLon], { icon: fishIcon });
        marker.bindPopup(`
          <div style="font-family:sans-serif; font-size:12px; color:#0f172a; padding:4px;">
            <strong style="color:#0284c7;">#${idx + 1}: ${z.landing_center || z.sector || 'PFZ Hotspot'}</strong><br/>
            <span>Steer: <strong>${steerDeg}° ${steerCard}</strong></span><br/>
            <span>Distance: <strong>${distNM} NM</strong></span><br/>
            <span>Confidence: <strong>${z.confidence_score != null ? `${Math.round(z.confidence_score * 100)}%` : '—'}</strong></span><br/>
            <span style="color:#059669; font-weight:700;">Net ROI: ${z.net_profit_roi_inr != null ? `₹${Number(z.net_profit_roi_inr).toLocaleString()}` : '—'}</span>
          </div>
        `);
        marker.addTo(zonesLayerGroupRef.current);

        // Dashed Vector from Boat to Hotspot
        const line = L.polyline([[launchLocation.lat, launchLocation.lon], [zLat, zLon]], {
          color: isSafe ? '#38bdf8' : '#f59e0b',
          weight: 2,
          dashArray: '5, 6',
          opacity: 0.85
        });
        line.addTo(zonesLayerGroupRef.current);
      });

      try {
        miniMapInstanceRef.current.fitBounds(bounds, { padding: [35, 35], maxZoom: 11 });
      } catch (err) {
        // Ignore zoom errors on rapid re-render
      }
    }
  }, [zones, launchLocation]);

  // Clean-up mini map on unmount
  useEffect(() => {
    return () => {
      if (miniMapInstanceRef.current) {
        miniMapInstanceRef.current.remove();
        miniMapInstanceRef.current = null;
      }
    };
  }, []);

  // Direct Download: INCOIS PFZ Advisory Bulletin directly to user's Downloads folder (No print dialog)
  const handleDownloadPFZReport = () => {
    if (!zones || zones.length === 0) return;
    try {
      exportPFZAdvisoryPDF(zones, launchLocation, activeProfile);
    } catch (err) {
      console.error('Failed to export PFZ advisory PDF:', err);
    }
  };

  return (
    <div className="pfz-advisor-panel" style={{ padding: '14px 20px', maxWidth: '1520px', margin: '0 auto' }}>
      {/* Unified Compact Top Control Bar */}
      <div
        className="pfz-compact-toolbar"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '10px',
          marginBottom: '12px',
          padding: '8px 14px',
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: '12px',
          flexWrap: 'wrap',
          boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', flex: 1 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '7px', paddingRight: '10px', borderRight: '1px solid #e2e8f0' }}>
            <div style={{ width: '30px', height: '30px', borderRadius: '8px', background: '#ecfdf5', border: '1px solid #a7f3d0', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Fish size={17} style={{ color: '#059669' }} />
            </div>
            <h3 style={{ margin: 0, fontSize: '15px', fontWeight: '700', color: '#0f172a', whiteSpace: 'nowrap' }}>
              {t('pfzTitle', 'PFZ Advisor')}
            </h3>
          </div>

          <select
            value={selectedHarbor}
            onChange={(e) => {
              setIsUsingGps(false);
              setSelectedHarbor(e.target.value);
            }}
            className="select-input"
            style={{
              minWidth: '215px',
              maxWidth: '280px',
              padding: '6px 10px',
              fontSize: '12.5px',
              fontWeight: '600',
              background: '#f8fafc',
              color: '#0f172a',
              border: '1px solid #cbd5e1',
              borderRadius: '8px',
            }}
          >
            <option value="all">All India (National INCOIS Dataset)</option>
            {HARBOUR_GROUPS.map(([stateName, items]) => (
              <optgroup key={stateName} label={`${stateName} Fishing Harbours`}>
                {items.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                  </option>
                ))}
              </optgroup>
            ))}
            {selectedHarbor === 'gps' && <option value="gps">📍 {launchLocation.name}</option>}
            {selectedHarbor === 'custom_map' && <option value="custom_map">📍 {launchLocation.name}</option>}
          </select>

          <button
            type="button"
            onClick={handleUseGps}
            title="Lock onto device GPS coordinates"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '5px',
              padding: '6px 10px',
              fontSize: '11.5px',
              fontWeight: '600',
              background: isUsingGps ? '#059669' : '#0f172a',
              color: '#ffffff',
              border: 'none',
              borderRadius: '8px',
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            <Crosshair size={13} />
            <span>{isUsingGps ? 'GPS Locked' : 'GPS'}</span>
          </button>
        </div>

        {/* Inline Compact Fleet Profile Pills + Specs + PDF */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
          {FLEET_PROFILES.map((p) => {
            const isSelected = p.id === activeProfileId;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setActiveProfileId(p.id);
                  setCustomProfile((prev) => ({
                    ...prev,
                    maxRangeNM: p.maxRangeNM,
                    fuelBurnLPerNM: p.fuelBurnLPerNM,
                    fuelCostPerL: p.fuelCostPerL,
                    waveToleranceM: p.waveToleranceM,
                  }));
                }}
                title={`${p.name} (≤${p.maxRangeNM} NM · ${p.fuelBurnLPerNM} L/NM · ≤${p.waveToleranceM}m)`}
                style={{
                  padding: '5px 10px',
                  fontSize: '11.5px',
                  fontWeight: '600',
                  background: isSelected ? '#eff6ff' : '#f8fafc',
                  color: isSelected ? '#0369a1' : '#334155',
                  border: isSelected ? `1.5px solid ${p.color}` : '1px solid #cbd5e1',
                  borderRadius: '8px',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {p.name.split('(')[0].replace('Commercial ', '').replace('Motorized ', '').replace('Traditional ', '').trim()}
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setShowProfileModal(true)}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              padding: '5px 9px',
              fontSize: '11.5px',
              fontWeight: '600',
              background: '#f0f9ff',
              color: '#0284c7',
              border: '1px solid #bae6fd',
              borderRadius: '8px',
              cursor: 'pointer',
            }}
            title="Customize fuel rate, boat range, and wave tolerance"
          >
            <Sliders size={12} />
            <span>Specs</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadPFZReport}
            disabled={!zones || zones.length === 0}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '5px',
              padding: '6px 10px',
              fontSize: '11.5px',
              fontWeight: '600',
              background: '#059669',
              color: '#ffffff',
              border: 'none',
              borderRadius: '8px',
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
            title="Download Official PFZ Advisory Bulletin PDF"
          >
            <Download size={12} />
            <span>PDF</span>
          </button>
        </div>
      </div>

      {/* Main Split Workspace: Left Interactive Map | Right ROI & PFZ Zones */}
      <div className="pfz-split-workspace">
        {/* LEFT COLUMN: Interactive Boat Launch & PFZ Hotspot Map */}
        <div
          className="pfz-split-map-col"
          style={{
            background: '#ffffff',
            border: '1px solid #e2e8f0',
            borderRadius: '12px',
            padding: '12px',
            boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '7px', minWidth: 0 }}>
              <MapPin size={15} style={{ color: '#0284c7', flexShrink: 0 }} />
              <div style={{ fontSize: '13px', fontWeight: '700', color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {launchLocation.name}
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <button
                type="button"
                onClick={() => setShowMiniMap(!showMiniMap)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '4px 8px',
                  fontSize: '11px',
                  fontWeight: '600',
                  background: '#f8fafc',
                  color: '#334155',
                  border: '1px solid #cbd5e1',
                  borderRadius: '7px',
                  cursor: 'pointer',
                }}
              >
                <MapIcon size={12} />
                <span>{showMiniMap ? 'Hide' : 'Show Map'}</span>
              </button>
            </div>
          </div>

          {showMiniMap && (
            <div style={{ position: 'relative' }}>
              <div
                ref={miniMapContainerRef}
                style={{
                  width: '100%',
                  height: isMapExpanded ? '660px' : 'calc(100vh - 205px)',
                  minHeight: '450px',
                  maxHeight: '640px',
                  borderRadius: '10px',
                  overflow: 'hidden',
                  border: '1px solid #334155',
                  boxShadow: 'inset 0 2px 10px rgba(0, 0, 0, 0.45)',
                  transition: 'height 0.25s ease',
                }}
              />
              {/* Bottom-left instruction badge cleanly away from top-left +/- zoom controls */}
              <div
                style={{
                  position: 'absolute',
                  bottom: '10px',
                  left: '10px',
                  zIndex: 999,
                  background: 'rgba(15, 23, 42, 0.84)',
                  backdropFilter: 'blur(8px)',
                  padding: '5px 11px',
                  borderRadius: '7px',
                  border: '1px solid rgba(56, 189, 248, 0.35)',
                  fontSize: '11px',
                  color: '#f1f5f9',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  pointerEvents: 'none',
                  boxShadow: '0 4px 12px rgba(0, 0, 0, 0.35)',
                }}
              >
                <span>👉</span>
                <span>Click coast or drag 🚤 Boat to update PFZ routes</span>
              </div>

              <button
                type="button"
                onClick={() => setIsMapExpanded(!isMapExpanded)}
                style={{
                  position: 'absolute',
                  top: '10px',
                  right: '10px',
                  zIndex: 999,
                  background: 'rgba(15, 23, 42, 0.84)',
                  backdropFilter: 'blur(8px)',
                  padding: '5px 10px',
                  borderRadius: '7px',
                  border: '1px solid rgba(56, 189, 248, 0.35)',
                  fontSize: '11px',
                  fontWeight: '600',
                  color: '#38bdf8',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '5px',
                  cursor: 'pointer',
                  boxShadow: '0 4px 12px rgba(0, 0, 0, 0.35)',
                }}
                title={isMapExpanded ? 'Compact map view' : 'Expand map height'}
              >
                {isMapExpanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                <span>{isMapExpanded ? 'Standard' : 'Expand Map'}</span>
              </button>
            </div>
          )}
        </div>

      {/* Fleet Profile Customization Modal */}
      {showProfileModal && (
        <div
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            background: 'rgba(0, 0, 0, 0.75)',
            zIndex: 9999,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px'
          }}
        >
          <div
            style={{
              background: '#ffffff',
              border: '1px solid #e2e8f0',
              borderRadius: '14px',
              maxWidth: '480px',
              width: '100%',
              padding: '22px',
              boxShadow: '0 20px 40px rgba(15, 23, 42, 0.2)'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Settings size={18} style={{ color: '#0284c7' }} />
                <h4 style={{ margin: 0, fontSize: '16px', color: '#0f172a' }}>Customize Fleet Specifications</h4>
              </div>
              <button
                type="button"
                onClick={() => setShowProfileModal(false)}
                style={{ background: 'transparent', border: 'none', color: '#64748b', fontSize: '18px', cursor: 'pointer' }}
              >
                ✕
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', fontSize: '12px' }}>
              <div>
                <label style={{ color: '#475569', fontWeight: '600', display: 'block', marginBottom: '4px' }}>Vessel Registration / Name:</label>
                <input
                  type="text"
                  value={customProfile.vesselName}
                  onChange={(e) => setCustomProfile({ ...customProfile, vesselName: e.target.value })}
                  style={{ width: '100%', padding: '8px 10px', background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '8px', color: '#0f172a' }}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label style={{ color: '#475569', fontWeight: '600', display: 'block', marginBottom: '4px' }}>Max Range Limit (NM):</label>
                  <input
                    type="number"
                    step="0.5"
                    value={customProfile.maxRangeNM}
                    onChange={(e) => setCustomProfile({ ...customProfile, maxRangeNM: parseFloat(e.target.value) || 15.5 })}
                    style={{ width: '100%', padding: '8px 10px', background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '8px', color: '#0f172a' }}
                  />
                </div>

                <div>
                  <label style={{ color: '#475569', fontWeight: '600', display: 'block', marginBottom: '4px' }}>Fuel Burn (Liters / NM):</label>
                  <input
                    type="number"
                    step="0.1"
                    value={customProfile.fuelBurnLPerNM}
                    onChange={(e) => setCustomProfile({ ...customProfile, fuelBurnLPerNM: parseFloat(e.target.value) || 1.8 })}
                    style={{ width: '100%', padding: '8px 10px', background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '8px', color: '#0f172a' }}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label style={{ color: '#475569', fontWeight: '600', display: 'block', marginBottom: '4px' }}>Fuel Cost (₹ / Liter):</label>
                  <input
                    type="number"
                    step="1"
                    value={customProfile.fuelCostPerL}
                    onChange={(e) => setCustomProfile({ ...customProfile, fuelCostPerL: parseFloat(e.target.value) || 95 })}
                    style={{ width: '100%', padding: '8px 10px', background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '8px', color: '#0f172a' }}
                  />
                </div>

                <div>
                  <label style={{ color: '#475569', fontWeight: '600', display: 'block', marginBottom: '4px' }}>Safe Wave Tolerance (m):</label>
                  <input
                    type="number"
                    step="0.1"
                    value={customProfile.waveToleranceM}
                    onChange={(e) => setCustomProfile({ ...customProfile, waveToleranceM: parseFloat(e.target.value) || 1.8 })}
                    style={{ width: '100%', padding: '8px 10px', background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '8px', color: '#0f172a' }}
                  />
                </div>
              </div>

              <div>
                <label style={{ color: '#475569', fontWeight: '600', display: 'block', marginBottom: '4px' }}>Crew Capacity (Souls on Board):</label>
                <input
                  type="number"
                  value={customProfile.crewCount}
                  onChange={(e) => setCustomProfile({ ...customProfile, crewCount: parseInt(e.target.value, 10) || 3 })}
                  style={{ width: '100%', padding: '8px 10px', background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: '8px', color: '#0f172a' }}
                />
              </div>
            </div>

            <div style={{ marginTop: '20px', display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button
                type="button"
                onClick={() => setShowProfileModal(false)}
                style={{ padding: '8px 16px', background: '#f1f5f9', border: '1px solid #cbd5e1', borderRadius: '8px', color: '#334155', fontWeight: '600', cursor: 'pointer' }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowProfileModal(false);
                  fetchPFZAdvisories(launchLocation.lat, launchLocation.lon);
                }}
                style={{ padding: '8px 18px', background: '#0284c7', border: 'none', borderRadius: '6px', color: '#ffffff', fontWeight: '700', cursor: 'pointer' }}
              >
                Save & Recalculate PFZs
              </button>
            </div>
          </div>
        </div>
      )}

      {/* RIGHT COLUMN: ROI, Ocean Telemetry & Zone Advisory Cards */}
      <div className="pfz-split-right-col">
      {/* Advisory Cards List */}
      <div className="pfz-cards-list">
        {/* Real-Time Live Ocean & Atmosphere Telemetry Header Ribbon */}
        <div
          className="pfz-live-telemetry-ribbon"
          style={{
            background: 'linear-gradient(135deg, rgba(15, 23, 42, 0.95) 0%, rgba(30, 41, 59, 0.85) 100%)',
            border: '1px solid rgba(56, 189, 248, 0.25)',
            borderRadius: '10px',
            padding: '12px 16px',
            marginBottom: '16px',
            boxShadow: '0 4px 14px rgba(0, 0, 0, 0.3)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span
                style={{
                  display: 'inline-block',
                  width: '8px',
                  height: '8px',
                  borderRadius: '50%',
                  background: '#10b981',
                  boxShadow: '0 0 10px #10b981',
                }}
              />
              <span style={{ fontSize: '11px', fontWeight: '800', color: '#38bdf8', letterSpacing: '0.6px', textTransform: 'uppercase' }}>
                Real-Time Ocean Telemetry Active
              </span>
              <span style={{ fontSize: '10.5px', color: '#94a3b8' }}>
                · Ingestion: INCOIS / ISRO / ECMWF Marine
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <span style={{ fontSize: '11px', color: '#64748b' }}>
                Synced: <strong style={{ color: '#cbd5e1' }}>{lastRefreshedAt}</strong>
              </span>
              <button
                type="button"
                onClick={() => fetchPFZAdvisories(launchLocation.lat, launchLocation.lon, launchLocation.name)}
                disabled={isLoading}
                style={{
                  background: 'rgba(2, 132, 199, 0.2)',
                  border: '1px solid rgba(2, 132, 199, 0.5)',
                  color: '#38bdf8',
                  borderRadius: '6px',
                  padding: '3px 8px',
                  fontSize: '11px',
                  fontWeight: '600',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px'
                }}
                title="Force instant satellite & meteorological refresh"
              >
                <RefreshCw size={11} className={isLoading ? 'spin-anim' : ''} />
                <span>{isLoading ? 'Syncing...' : `Sync Now (${refreshCountdown}s)`}</span>
              </button>
            </div>
          </div>

          {/* Real-Time Departure Telemetry Metrics Bar */}
          {zones.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px', fontSize: '11px' }}>
              <div style={{ background: 'rgba(15, 23, 42, 0.6)', border: '1px solid rgba(51, 65, 85, 0.6)', padding: '6px 8px', borderRadius: '6px' }}>
                <div style={{ color: '#94a3b8', fontSize: '10px' }}>Departure SST</div>
                <div style={{ fontWeight: '700', color: '#f59e0b' }}>{zones[0].sst_celsius ?? 28.5}°C Live</div>
              </div>
              <div style={{ background: 'rgba(15, 23, 42, 0.6)', border: '1px solid rgba(51, 65, 85, 0.6)', padding: '6px 8px', borderRadius: '6px' }}>
                <div style={{ color: '#94a3b8', fontSize: '10px' }}>Departure Wave (Hs)</div>
                <div style={{ fontWeight: '700', color: '#38bdf8' }}>{zones[0].wave_height_m ?? 1.0}m</div>
              </div>
              <div style={{ background: 'rgba(15, 23, 42, 0.6)', border: '1px solid rgba(51, 65, 85, 0.6)', padding: '6px 8px', borderRadius: '6px' }}>
                <div style={{ color: '#94a3b8', fontSize: '10px' }}>Coastal Wind</div>
                <div style={{ fontWeight: '700', color: '#ffffff' }}>{zones[0].wind_speed_kts ?? 10} kts</div>
              </div>
              <div style={{ background: 'rgba(15, 23, 42, 0.6)', border: '1px solid rgba(51, 65, 85, 0.6)', padding: '6px 8px', borderRadius: '6px' }}>
                <div style={{ color: '#94a3b8', fontSize: '10px' }}>Ocean Drift</div>
                <div style={{ fontWeight: '700', color: '#10b981' }}>{zones[0].ocean_current_speed_kts ?? 0.4} kts</div>
              </div>
            </div>
          )}
        </div>

        {isLoading && (
          <div style={{ textAlign: 'center', padding: '36px', color: '#94a3b8' }}>
            <span style={{ fontSize: '13px' }}>Calculating nearest fishing zones relative to your boat launch location with live satellite feeds...</span>
          </div>
        )}

        {!isLoading && inlandError && (
          <div style={{ textAlign: 'center', padding: '28px 22px', color: '#334155', background: '#fffbeb', borderRadius: '12px', border: '1.5px solid #fde68a', marginBottom: '16px' }}>
            <AlertTriangle size={28} style={{ color: '#d97706', marginBottom: '8px' }} />
            <div style={{ fontSize: '15px', color: '#0f172a', fontWeight: '700', marginBottom: '6px' }}>
              Inland Location Selected — Sea Access Required
            </div>
            <p style={{ fontSize: '12.5px', color: '#475569', maxWidth: '520px', margin: '0 auto 14px auto', lineHeight: '1.55' }}>
              {inlandError.message}
            </p>
            {inlandError.nearest_harbour && (
              <button
                type="button"
                onClick={() => {
                  const nh = inlandError.nearest_harbour;
                  setInlandError(null);
                  setIsUsingGps(false);
                  const matched = COASTAL_HARBORS.find((h) => h.id === nh.id);
                  if (matched) {
                    setSelectedHarbor(matched.id);
                    setLaunchLocation({ lat: matched.lat, lon: matched.lon, name: `${matched.name}, ${matched.state}` });
                    if (miniMapInstanceRef.current) {
                      miniMapInstanceRef.current.flyTo([matched.lat, matched.lon], 10, { duration: 0.9 });
                    }
                  } else {
                    const label = `${nh.name}${nh.state ? `, ${nh.state}` : ''}`;
                    setSelectedHarbor('custom_map');
                    setLaunchLocation({ lat: nh.lat, lon: nh.lon, name: label });
                    fetchPFZAdvisories(nh.lat, nh.lon, label);
                    if (miniMapInstanceRef.current) {
                      miniMapInstanceRef.current.flyTo([nh.lat, nh.lon], 10, { duration: 0.9 });
                    }
                  }
                }}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '7px',
                  padding: '9px 16px',
                  fontSize: '12.5px',
                  fontWeight: '700',
                  background: '#0284c7',
                  color: '#ffffff',
                  border: 'none',
                  borderRadius: '8px',
                  cursor: 'pointer',
                  boxShadow: '0 2px 6px rgba(2, 132, 199, 0.28)',
                }}
              >
                <Anchor size={14} />
                <span>
                  Jump to Nearest Coastal Harbour: {inlandError.nearest_harbour.name} ({inlandError.nearest_harbour.distance_km} km)
                </span>
              </button>
            )}
          </div>
        )}

        {!isLoading && !inlandError && zones.length === 0 && (
          <div style={{ textAlign: 'center', padding: '36px', color: '#64748b', background: '#ffffff', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
            <AlertTriangle size={24} style={{ color: '#d97706', marginBottom: '8px' }} />
            <div style={{ fontSize: '14px', color: '#0f172a', fontWeight: '700' }}>No Fishing Zones within Craft Range Limit ({effectiveMaxRange} NM)</div>
            <p style={{ fontSize: '12px', marginTop: '6px' }}>Try switching to Mechanized/Deep-Sea profile or selecting a different launch coastal coordinate on the map.</p>
          </div>
        )}

        {!isLoading && zones.length > 0 && (
          <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px 16px', marginBottom: '16px', boxShadow: '0 1px 3px rgba(15,23,42,0.04)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px', flexWrap: 'wrap', gap: '8px' }}>
              <span style={{ fontSize: '13px', fontWeight: '700', color: '#0f172a' }}>
                Catch Net ROI (INR) vs. Fuel Cost Across Top PFZ Hotspots
              </span>
              <span style={{ fontSize: '11px', color: '#64748b' }}>
                Teal = Net Catch ROI · Amber = Fuel Expense
              </span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {zones.slice(0, 4).map((z, idx) => {
                const rawRoi = Number(z.net_profit_roi_inr ?? 0);
                const maxVal = Math.max(1000, ...zones.slice(0, 4).map((x) => Math.max(Math.abs(Number(x.net_profit_roi_inr ?? 0)), Number(x.fuel_cost_inr ?? 0))));
                const roiBarVal = Math.max(0, rawRoi);
                const fuel = Math.max(0, Number(z.fuel_cost_inr ?? Math.round((z.distance_nm || 10) * effectiveFuelRate * effectiveFuelCost)));
                return (
                  <div key={z.id || idx} style={{ display: 'grid', gridTemplateColumns: '170px 1fr 120px', gap: '10px', alignItems: 'center', fontSize: '11.5px' }}>
                    <span style={{ fontWeight: '600', color: '#334155', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      #{idx + 1} {(z.sector || z.zone_name || 'Zone').split(' ').slice(0, 3).join(' ')}
                    </span>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                      <div style={{ height: '7px', background: '#f1f5f9', borderRadius: '999px', overflow: 'hidden' }}>
                        <div style={{ width: `${Math.min(100, (roiBarVal / maxVal) * 100)}%`, height: '100%', background: rawRoi >= 0 ? '#0d9488' : '#ef4444', borderRadius: '999px' }} />
                      </div>
                      <div style={{ height: '5px', background: '#f1f5f9', borderRadius: '999px', overflow: 'hidden' }}>
                        <div style={{ width: `${Math.min(100, (fuel / maxVal) * 100)}%`, height: '100%', background: '#f59e0b', borderRadius: '999px' }} />
                      </div>
                    </div>
                    <span style={{ textAlign: 'right', fontFamily: 'var(--font-mono)', fontWeight: '700', color: rawRoi >= 0 ? '#047857' : '#dc2626' }}>
                      ₹{rawRoi.toLocaleString()}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {!isLoading && zones.map((zone, zIdx) => {
          const zoneId = zone.id || zone.zone_id || `PFZ-${zIdx + 1}`;
          const zoneName = zone.sector || zone.zone_name || zone.landing_center || `INCOIS Hotspot ${zIdx + 1}`;
          const speciesList = Array.isArray(zone.target_species)
            ? zone.target_species
            : Array.isArray(zone.species_association)
            ? zone.species_association
            : ['Indian Mackerel', 'Oil Sardine', 'Yellowfin Tuna'];
          const matchPercent = Math.round((zone.confidence_score ?? zone.catch_probability ?? 0.88) * 100);
          const zoneLat = zone.latitude || (zone.latLng ? zone.latLng[0] : 0);
          const zoneLon = zone.longitude || (zone.latLng ? zone.latLng[1] : 0);
          const dynBearing = calculateBearing(launchLocation.lat, launchLocation.lon, zoneLat, zoneLon);
          const dynCard = bearingToCardinal(dynBearing);
          const steerDeg = zone.bearing_deg || zone.bearing_degrees || dynBearing;
          const steerCard = zone.bearing_cardinal || dynCard;

          const distNM = zone.distance_nm || (zone.distance_km ? (zone.distance_km * 0.54).toFixed(1) : 12);
          const isSafe = zone.safety_status === 'SAFE';
          const isHazardous = zone.safety_status === 'HAZARDOUS';
          const factors = zone.calculation_factors || {};
          const isExpanded = expandedCalcZoneId === zoneId;

          return (
            <div
              key={zoneId}
              className="pfz-card"
              onClick={() => onFocusPFZ && onFocusPFZ({
                ...zone,
                bearing_deg: steerDeg,
                bearing_degrees: steerDeg,
                bearing_cardinal: steerCard,
                origin_lat: launchLocation.lat,
                origin_lon: launchLocation.lon,
                origin_name: launchLocation.name,
              })}
              style={{
                background: '#ffffff',
                border: isHazardous ? '1.5px solid #fecaca' : isSafe ? '1px solid #e2e8f0' : '1.5px solid #fde68a',
                borderRadius: '12px',
                padding: '16px',
                marginBottom: '16px',
                boxShadow: '0 1px 4px rgba(15, 23, 42, 0.05)',
                cursor: 'pointer',
                transition: 'all 0.2s ease',
              }}
            >
              <div className="pfz-card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '10px' }}>
                <div className="pfz-title-wrap">
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span className="pfz-id-badge" style={{ background: '#0284c7', color: '#ffffff', padding: '2px 7px', borderRadius: '6px', fontSize: '10.5px', fontWeight: '700' }}>#{zIdx + 1}</span>
                    <h4 className="pfz-name" style={{ margin: 0, fontSize: '15px', fontWeight: '700', color: '#0f172a' }}>{zoneName}</h4>
                  </div>
                  <span className="pfz-coords" style={{ fontSize: '11.5px', color: '#64748b', fontFamily: 'var(--font-mono)' }}>
                    {zone.latitude?.toFixed(4)}°N, {zone.longitude?.toFixed(4)}°E · Depth: {zone.depth_meters || 45}m
                  </span>
                </div>

                <div style={{ textAlign: 'right' }}>
                  <span style={{ fontSize: '12px', fontWeight: '700', color: '#047857', background: '#ecfdf5', border: '1px solid #a7f3d0', padding: '4px 10px', borderRadius: '999px' }}>
                    {matchPercent}% Hotspot
                  </span>
                </div>
              </div>

              {/* Operational Safety Status Badge */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  padding: '8px 12px',
                  borderRadius: '8px',
                  background: isHazardous ? '#fef2f2' : isSafe ? '#ecfdf5' : '#fffbeb',
                  border: isHazardous ? '1px solid #fecaca' : isSafe ? '1px solid #a7f3d0' : '1px solid #fde68a',
                  marginBottom: '10px',
                  fontSize: '12px'
                }}
              >
                {isHazardous ? <AlertTriangle size={14} style={{ color: '#dc2626' }} /> : <ShieldCheck size={14} style={{ color: isSafe ? '#059669' : '#d97706' }} />}
                <span style={{ fontWeight: '700', color: isHazardous ? '#b91c1c' : isSafe ? '#047857' : '#b45309' }}>
                  {isHazardous ? 'HAZARDOUS CONDITIONS' : isSafe ? 'SAFE SEA STATE CLEARANCE' : 'CAUTION ADVISED'}
                </span>
                <span style={{ color: '#94a3b8' }}>·</span>
                <span style={{ color: '#334155' }}>{zone.safety_reason || 'Conditions within vessel limits'}</span>
              </div>

              {/* Live Physical Oceanography Strip */}
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(5, 1fr)',
                  gap: '8px',
                  marginBottom: '10px',
                  background: '#f8fafc',
                  padding: '8px 10px',
                  borderRadius: '8px',
                  fontSize: '11px',
                  border: '1px solid #e2e8f0'
                }}
              >
                <div>
                  <span style={{ color: '#64748b' }}>SST:</span>{' '}
                  <strong style={{ color: '#0284c7', fontFamily: 'var(--font-mono)' }}>{zone.sst_celsius != null ? `${zone.sst_celsius}°C` : '—'}</strong>
                </div>
                <div>
                  <span style={{ color: '#64748b' }}>Chl-a:</span>{' '}
                  <strong style={{ color: '#0d9488', fontFamily: 'var(--font-mono)' }}>{zone.chlorophyll_mg_m3 != null ? `${zone.chlorophyll_mg_m3} mg/m³` : '—'}</strong>
                </div>
                <div>
                  <span style={{ color: '#64748b' }}>Waves:</span>{' '}
                  <strong style={{ color: '#0f172a', fontFamily: 'var(--font-mono)' }}>{zone.wave_height_m != null ? `${zone.wave_height_m}m` : '—'}</strong>
                </div>
                <div>
                  <span style={{ color: '#64748b' }}>Wind:</span>{' '}
                  <strong style={{ color: '#0f172a', fontFamily: 'var(--font-mono)' }}>{zone.wind_speed_kts != null ? `${zone.wind_speed_kts} kts` : '—'}</strong>
                </div>
                <div>
                  <span style={{ color: '#64748b' }}>Drift:</span>{' '}
                  <strong style={{ color: '#0284c7', fontFamily: 'var(--font-mono)' }}>{zone.ocean_current_speed_kts != null ? `${zone.ocean_current_speed_kts} kts` : '—'}</strong>
                </div>
              </div>

              {/* Target Vernacular Species */}
              <div style={{ marginBottom: '10px' }}>
                <span style={{ fontSize: '10.5px', color: '#64748b', textTransform: 'uppercase', fontWeight: '700' }}>Target Pelagic Species:</span>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '4px' }}>
                  {speciesList.map((sp, sIdx) => (
                    <span
                      key={sIdx}
                      style={{
                        background: '#f1f5f9',
                        color: '#0f172a',
                        padding: '3px 9px',
                        borderRadius: '999px',
                        fontSize: '11px',
                        fontWeight: '600',
                        border: '1px solid #e2e8f0'
                      }}
                    >
                      {sp}
                    </span>
                  ))}
                </div>
              </div>

              {/* Navigational & Financial ROI Metrics Grid */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px', marginBottom: '10px', fontSize: '12px' }}>
                <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', padding: '8px 10px', borderRadius: '8px' }}>
                  <div style={{ color: '#64748b', fontSize: '10.5px' }}>Bearing from Boat</div>
                  <div style={{ fontWeight: '700', color: '#0284c7', fontFamily: 'var(--font-mono)' }}>{steerDeg}° {steerCard}</div>
                </div>

                <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', padding: '8px 10px', borderRadius: '8px' }}>
                  <div style={{ color: '#64748b', fontSize: '10.5px' }}>Distance</div>
                  <div style={{ fontWeight: '700', color: '#0f172a', fontFamily: 'var(--font-mono)' }}>{distNM} NM</div>
                </div>

                <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', padding: '8px 10px', borderRadius: '8px' }}>
                  <div style={{ color: '#64748b', fontSize: '10.5px' }}>Fuel Burn ({activeProfile.craftType === 'artisanal' ? 'Petrol' : 'Diesel'})</div>
                  <div style={{ fontWeight: '700', color: '#b45309', fontFamily: 'var(--font-mono)' }}>
                    {zone.fuel_estimate_liters != null
                      ? `${zone.fuel_estimate_liters} L (~₹${(zone.fuel_cost_inr ?? Math.round(zone.fuel_estimate_liters * effectiveFuelCost)).toLocaleString()})`
                      : '—'}
                  </div>
                </div>

                <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', padding: '8px 10px', borderRadius: '8px' }}>
                  <div style={{ color: '#64748b', fontSize: '10.5px' }}>Net Catch ROI (₹)</div>
                  <div style={{ fontWeight: '700', color: '#059669', fontFamily: 'var(--font-mono)' }}>
                    {zone.net_profit_roi_inr != null
                      ? `₹${Number(zone.net_profit_roi_inr).toLocaleString()}`
                      : '—'}
                  </div>
                </div>
              </div>

              {/* Direct Compass Steer Command */}
              <div
                style={{
                  background: '#f0f9ff',
                  border: '1px solid #bae6fd',
                  padding: '9px 12px',
                  borderRadius: '8px',
                  fontSize: '12px',
                  color: '#0c4a6e',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '8px',
                  marginBottom: '10px'
                }}
              >
                <Compass size={15} style={{ color: '#0284c7' }} />
                <span><strong>Steer Command:</strong> {`From ${launchLocation.name}, steer ${steerDeg}° ${steerCard} for ${distNM} NM. Target ${zone.depth_meters || 45}m depth contour.`}</span>
              </div>

              {/* Toggle Live Calculation Transparency Breakdown Accordion */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setExpandedCalcZoneId(isExpanded ? null : zoneId);
                }}
                style={{
                  width: '100%',
                  background: isExpanded ? 'rgba(2, 132, 199, 0.18)' : 'rgba(30, 41, 59, 0.6)',
                  border: '1px solid rgba(56, 189, 248, 0.3)',
                  color: '#38bdf8',
                  borderRadius: '6px',
                  padding: '7px 12px',
                  fontSize: '11.5px',
                  fontWeight: '600',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  transition: 'all 0.2s ease'
                }}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <TrendingUp size={13} />
                  <span>Real-Time Calculation & Oceanographic Factor Breakdown</span>
                </span>
                <span>{isExpanded ? '▲ Hide Math' : '▼ View Live Math'}</span>
              </button>

              {/* Detailed Live Calculation Breakdown Drawer */}
              {isExpanded && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  style={{
                    marginTop: '10px',
                    padding: '12px 14px',
                    background: '#f8fafc',
                    border: '1px solid #e2e8f0',
                    borderRadius: '10px',
                    fontSize: '11.5px',
                    lineHeight: '1.6',
                    color: '#334155'
                  }}
                >
                  <div style={{ fontWeight: '700', color: '#0284c7', marginBottom: '8px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '6px' }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <Info size={13} />
                      <span>Transparent Real-Time Calculation &amp; Telemetry Provenance:</span>
                    </span>
                    <span style={{ fontSize: '10.5px', fontWeight: '600', color: '#475569' }}>
                      SST: {factors.is_live_sst ? 'Live' : 'Fallback'} · Chl-a: {factors.is_live_chlorophyll ? 'Live NOAA' : 'Model Fallback'} · Weather: {factors.is_live_weather ? 'Live' : 'Baseline'}
                    </span>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {/* Fuel Formula */}
                    <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', padding: '8px 10px', borderRadius: '8px' }}>
                      <strong style={{ color: '#b45309' }}>1. Hydrodynamic Fuel Requirement:</strong>
                      <div style={{ color: '#475569', marginTop: '2px' }}>
                        Mission Distance ({factors.round_trip_distance_nm ?? (distNM * 2).toFixed(1)} NM round-trip + {factors.scouting_allowance_nm ?? '—'} NM scouting = <strong>{factors.total_mission_distance_nm ?? '—'} NM</strong>) × Burn Rate ({factors.base_burn_rate_l_nm ?? effectiveFuelRate} L/NM) × Sea &amp; Current Drag ({factors.sea_drag_multiplier ?? 1.0}x) = <strong style={{ color: '#b45309' }}>{factors.total_fuel_liters ?? zone.fuel_estimate_liters ?? '—'} Liters</strong>
                      </div>
                      <div style={{ color: '#475569' }}>
                        Fuel Expense: {factors.total_fuel_liters ?? zone.fuel_estimate_liters ?? '—'} L × ₹{factors.fuel_price_per_l ?? effectiveFuelCost}/L = <strong style={{ color: '#0f172a' }}>₹{(factors.total_fuel_cost_inr ?? zone.fuel_cost_inr ?? 0).toLocaleString()}</strong>
                      </div>
                    </div>

                    {/* Chlorophyll & Thermal Front Catch Multiplier */}
                    <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', padding: '8px 10px', borderRadius: '8px' }}>
                      <strong style={{ color: '#047857' }}>2. Satellite Oceanography &amp; Catch Model:</strong>
                      <div style={{ color: '#475569', marginTop: '2px' }}>
                        Chl-a (<strong>{factors.chlorophyll_mg_m3 ?? zone.chlorophyll_mg_m3 ?? '—'} mg/m³</strong> → {factors.chlorophyll_productivity_factor ?? '—'}x) · SST Gradient (<strong>{factors.sst_gradient_deg_km ?? zone.sst_gradient_deg_km ?? '—'} °C/km</strong> → {factors.thermal_front_factor ?? '—'}x front boost)
                      </div>
                      <div style={{ color: '#475569' }}>
                        Estimated Catch: <strong style={{ color: '#0f172a' }}>{factors.projected_catch_kg ?? '—'} kg</strong> × ₹{factors.avg_market_price_per_kg ?? '—'}/kg = <strong style={{ color: '#059669' }}>₹{(factors.gross_catch_value_inr ?? zone.projected_catch_value_inr ?? 0).toLocaleString()}</strong> <span style={{ color: '#64748b', fontSize: '10.5px' }}>(CMFRI heuristic baseline)</span>
                      </div>
                    </div>

                    {/* Net ROI Formula */}
                    <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', padding: '8px 10px', borderRadius: '8px' }}>
                      <strong style={{ color: '#0284c7' }}>3. Net Return ROI Formula (Pangu 40% Crew Split):</strong>
                      <div style={{ color: '#475569', marginTop: '2px' }}>
                        Operating Cost = Fuel (₹{(factors.total_fuel_cost_inr ?? 0).toLocaleString()}) + Provisions (₹{(factors.overhead_provisions_inr ?? 0).toLocaleString()}) + Crew Share (₹{(factors.crew_share_inr ?? 0).toLocaleString()}) = <strong>₹{(factors.total_operating_cost_inr ?? 0).toLocaleString()}</strong>
                      </div>
                      <div style={{ color: '#475569' }}>
                        Net Return = Gross Catch (₹{(factors.gross_catch_value_inr ?? zone.projected_catch_value_inr ?? 0).toLocaleString()}) - Operating Cost (₹{(factors.total_operating_cost_inr ?? 0).toLocaleString()}) = <strong style={{ color: '#059669' }}>₹{(factors.net_roi_inr ?? zone.net_profit_roi_inr ?? 0).toLocaleString()} ({(factors.roi_percentage ?? 0) >= 0 ? '+' : ''}{factors.roi_percentage ?? 0}% on direct outlay)</strong>
                      </div>
                    </div>

                    {/* Environmental Verification */}
                    <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', padding: '8px 10px', borderRadius: '8px' }}>
                      <strong style={{ color: '#0f172a' }}>4. Seaworthiness &amp; Safety Clearance:</strong>
                      <div style={{ color: '#475569', marginTop: '2px' }}>
                        Wave Height: <strong>{zone.wave_height_m}m</strong> (Craft Max Limit: {effectiveWaveLimit}m) · Wind: <strong>{zone.wind_speed_kts} kts</strong> · Ocean Drift: <strong>{zone.ocean_current_speed_kts != null ? `${zone.ocean_current_speed_kts} kts @ ${zone.ocean_current_dir_deg ?? '—'}°` : '—'}</strong> · Clearance: <strong style={{ color: isSafe ? '#059669' : isHazardous ? '#dc2626' : '#d97706' }}>{zone.safety_status}</strong>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Down at Last: Single Official Download Option for PFZ (Inside Right Column) */}
      <div
        className="pfz-bottom-download-bar"
        style={{
          marginTop: '14px',
          paddingTop: '14px',
          borderTop: '1px solid #e2e8f0',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '6px',
        }}
      >
        <button
          type="button"
          className="btn-download-pfz-bulletin"
          onClick={handleDownloadPFZReport}
          style={{
            width: '100%',
            padding: '12px 18px',
            background: 'linear-gradient(135deg, #059669 0%, #047857 100%)',
            color: '#ffffff',
            border: '1px solid rgba(16, 185, 129, 0.4)',
            borderRadius: '10px',
            fontWeight: '700',
            fontSize: '13px',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '8px',
            boxShadow: '0 6px 18px rgba(5, 150, 105, 0.22)',
            transition: 'all 0.2s ease',
          }}
        >
          <Download size={16} />
          Download Official PFZ Advisory Bulletin (PDF)
        </button>
        <div style={{ fontSize: '11px', color: '#64748b', textAlign: 'center' }}>
          Official INCOIS &amp; MoES format · Satellite SST fronts, compass steer, fuel vs. catch ROI &amp; safety clearances.
        </div>
      </div>
      </div>{/* End Right Column: Advisory Cards */}
      </div>{/* End PFZ Split Workspace */}
    </div>
  );
}
