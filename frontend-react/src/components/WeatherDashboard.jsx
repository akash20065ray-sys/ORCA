import React, { useState, useEffect, useRef, useCallback } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useLanguage } from '../context/LanguageContext';
import {
  CloudSun,
  Wind,
  Waves,
  Thermometer,
  Compass,
  Gauge,
  Eye,
  AlertTriangle,
  ShieldAlert,
  MapPin,
  Anchor,
  Clock,
  Sun,
  CloudRain,
  CloudLightning,
  Navigation,
  Crosshair,
  RefreshCw,
  Layers,
  Radio,
  Droplets,
  ArrowUpRight,
  CheckCircle2,
} from 'lucide-react';

const WEATHER_PORTS = [
  { id: 'kochi', name: 'Cochin Port (Kochi)', state: 'Kerala', lat: 9.9656, lon: 76.2425 },
  { id: 'munambam', name: 'Munambam Fishing Harbour', state: 'Kerala', lat: 10.1833, lon: 76.1667 },
  { id: 'mumbai', name: 'Sassoon Dock, Mumbai', state: 'Maharashtra', lat: 18.9142, lon: 72.8278 },
  { id: 'chennai', name: 'Kasimedu Harbour, Chennai', state: 'Tamil Nadu', lat: 13.1189, lon: 80.2978 },
  { id: 'visakhapatnam', name: 'Visakhapatnam Harbour', state: 'Andhra Pradesh', lat: 17.6868, lon: 83.2185 },
  { id: 'goa', name: 'Mormugao / Malim, Goa', state: 'Goa', lat: 15.4187, lon: 73.801 },
  { id: 'mangalore', name: 'New Mangalore Port', state: 'Karnataka', lat: 12.923, lon: 74.819 },
  { id: 'veraval', name: 'Veraval Fishing Port', state: 'Gujarat', lat: 20.9, lon: 70.3667 },
  { id: 'paradip', name: 'Paradip Port', state: 'Odisha', lat: 20.2644, lon: 86.6698 },
  { id: 'tuticorin', name: 'V.O.C. Harbour, Tuticorin', state: 'Tamil Nadu', lat: 8.7642, lon: 78.1348 },
  { id: 'beypore', name: 'Beypore Harbour (Calicut)', state: 'Kerala', lat: 11.1633, lon: 75.8078 },
  { id: 'porbandar', name: 'Porbandar Marine Port', state: 'Gujarat', lat: 21.6417, lon: 69.6293 },
];

function MiniWaveSparkline({ timeline }) {
  const vals = (timeline || []).map((h) => Number(h.wave_height_m)).filter((v) => Number.isFinite(v));
  if (vals.length < 2) return null;
  const minV = Math.min(...vals) - 0.1;
  const maxV = Math.max(...vals, minV + 0.3);
  const W = 130;
  const H = 28;
  const pts = vals.map((v, i) => `${((i / (vals.length - 1)) * W).toFixed(1)},${(H - ((v - minV) / (maxV - minV)) * (H - 4) - 2).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: '28px', marginTop: '6px' }}>
      <polyline fill="none" stroke="#0284c7" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" points={pts} />
    </svg>
  );
}

function WindCompassDial({ deg }) {
  const angle = Number.isFinite(Number(deg)) ? Number(deg) : 0;
  return (
    <svg viewBox="0 0 48 48" style={{ width: '44px', height: '44px', flexShrink: 0 }}>
      <circle cx="24" cy="24" r="20" fill="#f8fafc" stroke="#cbd5e1" strokeWidth="1.4" />
      <text x="24" y="10" textAnchor="middle" fill="#64748b" fontSize="6.5" fontWeight="700">N</text>
      <text x="40" y="26" textAnchor="middle" fill="#94a3b8" fontSize="6">E</text>
      <text x="24" y="42" textAnchor="middle" fill="#94a3b8" fontSize="6">S</text>
      <text x="8" y="26" textAnchor="middle" fill="#94a3b8" fontSize="6">W</text>
      <g transform={`rotate(${angle} 24 24)`}>
        <polygon points="24,11 27,24 24,21 21,24" fill="#0284c7" />
        <line x1="24" y1="21" x2="24" y2="34" stroke="#94a3b8" strokeWidth="1.5" strokeLinecap="round" />
      </g>
    </svg>
  );
}

function HourlyForecastSvgChart({ timeline }) {
  if (!timeline || timeline.length < 2) return null;
  const W = 720;
  const H = 165;
  const padL = 42;
  const padR = 42;
  const padT = 16;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const waves = timeline.map((h) => Number(h.wave_height_m) || 0);
  const winds = timeline.map((h) => Number(h.wind_speed_kts) || 0);
  const maxWave = Math.max(2.0, Math.ceil(Math.max(...waves) * 1.2 * 10) / 10);
  const maxWind = Math.max(15, Math.ceil(Math.max(...winds) * 1.25));
  const xAt = (i) => padL + (i / (timeline.length - 1)) * plotW;
  const yW = (v) => padT + plotH - (v / maxWave) * plotH;
  const yV = (v) => padT + plotH - (v / maxWind) * plotH;
  const wPts = waves.map((v, i) => `${xAt(i).toFixed(1)},${yW(v).toFixed(1)}`).join(' ');
  const vPts = winds.map((v, i) => `${xAt(i).toFixed(1)},${yV(v).toFixed(1)}`).join(' ');

  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', marginBottom: '12px' }}>
      {[0, 0.5, 1].map((t, idx) => {
        const y = padT + t * plotH;
        return (
          <g key={idx}>
            <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#e2e8f0" strokeDasharray="3 3" />
            <text x={padL - 5} y={y + 3} textAnchor="end" fill="#0284c7" fontSize="9.5" fontWeight="600">{((1 - t) * maxWave).toFixed(1)}m</text>
            <text x={W - padR + 5} y={y + 3} textAnchor="start" fill="#0d9488" fontSize="9.5" fontWeight="600">{Math.round((1 - t) * maxWind)}kt</text>
          </g>
        );
      })}
      <polyline fill="none" stroke="#0284c7" strokeWidth="2.4" strokeLinejoin="round" points={wPts} />
      <polyline fill="none" stroke="#0d9488" strokeWidth="2" strokeDasharray="4 3" points={vPts} />
      {timeline.map((h, i) => (
        <g key={i}>
          <circle cx={xAt(i)} cy={yW(waves[i])} r="3" fill="#0284c7" stroke="#ffffff" strokeWidth="1" />
          {i % 2 === 0 && (
            <text x={xAt(i)} y={H - 8} textAnchor="middle" fill="#64748b" fontSize="9">{(h.hour_display || `+${i}h`).replace(' (Now)', '')}</text>
          )}
        </g>
      ))}
    </svg>
  );
}

export default function WeatherDashboard() {
  const { t } = useLanguage();
  const [selectedPort, setSelectedPort] = useState('kochi');
  const [activeCoords, setActiveCoords] = useState({ lat: 9.9656, lon: 76.2425 });
  const [isUsingGps, setIsUsingGps] = useState(false);
  const [weatherData, setWeatherData] = useState(null);
  const [timeline12h, setTimeline12h] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [lastRefreshedAt, setLastRefreshedAt] = useState('');

  const miniMapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const markerRef = useRef(null);

  // Format current local time
  const getFormattedNow = useCallback(() => {
    const now = new Date();
    return now.toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
      timeZone: 'Asia/Kolkata',
    }) + ' IST';
  }, []);

  const fetchWeather = useCallback((portId, coords = null) => {
    setIsLoading(true);
    let url = `/api/weather/current?hours=24`;

    if (coords && coords.lat && coords.lon) {
      url += `&lat=${coords.lat}&lon=${coords.lon}`;
    } else if (portId && portId !== 'custom' && portId !== 'gps') {
      url += `&port=${portId}`;
    } else if (activeCoords.lat && activeCoords.lon) {
      url += `&lat=${activeCoords.lat}&lon=${activeCoords.lon}`;
    } else {
      url += `&port=kochi`;
    }

    fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        setIsLoading(false);
        setWeatherError(null);
        if (data && data.current) {
          setWeatherData(data);
          if (data.next_12_hours && Array.isArray(data.next_12_hours)) {
            setTimeline12h(data.next_12_hours);
          } else if (data.timeline && Array.isArray(data.timeline)) {
            setTimeline12h(data.timeline.slice(0, 12));
          }

          if (data.location && data.location.latitude && data.location.longitude) {
            const locCoords = { lat: data.location.latitude, lon: data.location.longitude };
            setActiveCoords(locCoords);
            if (markerRef.current) {
              markerRef.current.setLatLng([locCoords.lat, locCoords.lon]);
            }
          }
        }
        setLastRefreshedAt(getFormattedNow());
      })
      .catch((err) => {
        setIsLoading(false);
        setWeatherError('Live marine weather service unreachable.');
        console.error('Weather fetch failed:', err);
      });
  }, [activeCoords, getFormattedNow]);

  // Initial Load
  useEffect(() => {
    fetchWeather(selectedPort, activeCoords);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Initialize Right-Side Interactive Leaflet Mini-Map
  useEffect(() => {
    if (!miniMapContainerRef.current) return;

    if (!mapInstanceRef.current) {
      const map = L.map(miniMapContainerRef.current, {
        center: [activeCoords.lat, activeCoords.lon],
        zoom: 9,
        zoomControl: true,
        attributionControl: false,
      });

      // ArcGIS World Imagery Basemap
      L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
        maxZoom: 17,
      }).addTo(map);

      // OpenSeaMap Nautical Seamark Layer
      L.tileLayer('https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png', {
        maxZoom: 17,
        opacity: 0.7,
      }).addTo(map);

      // Custom Glowing Pulsing Radar Marker
      const radarPinHtml = `
        <div style="position: relative; width: 38px; height: 38px; cursor: grab;">
          <div style="
            position: absolute; top: 0; left: 0; width: 38px; height: 38px;
            border-radius: 50%; background: rgba(56, 189, 248, 0.4);
            border: 1.5px solid #38bdf8;
            box-shadow: 0 0 16px rgba(56, 189, 248, 0.8);
          "></div>
          <div style="
            position: absolute; top: 5px; left: 5px; width: 28px; height: 28px;
            background: linear-gradient(135deg, #0284c7 0%, #0369a1 100%);
            border: 2px solid #ffffff; border-radius: 50%;
            display: flex; align-items: center; justify-content: center;
            color: #ffffff; font-size: 14px; font-weight: 800;
            box-shadow: 0 4px 12px rgba(0,0,0,0.6);
          ">
            🛰️
          </div>
        </div>
      `;

      const radarIcon = L.divIcon({
        html: radarPinHtml,
        className: 'custom-weather-radar-pin',
        iconSize: [38, 38],
        iconAnchor: [19, 19],
      });

      const marker = L.marker([activeCoords.lat, activeCoords.lon], {
        icon: radarIcon,
        draggable: true,
        zIndexOffset: 1000,
      }).addTo(map);

      marker.bindTooltip(
        '<strong>📍 Target Marine Station</strong><br>Drag pin or click map to query weather',
        { direction: 'top', offset: [0, -20] }
      );

      // Marker Dragend Event
      marker.on('dragend', (e) => {
        const pos = e.target.getLatLng();
        const lat = parseFloat(pos.lat.toFixed(4));
        const lon = parseFloat(pos.lng.toFixed(4));
        setActiveCoords({ lat, lon });
        setIsUsingGps(false);
        setSelectedPort('custom');
        fetchWeather('custom', { lat, lon });
      });

      // Map Click Event: Relocate radar pin & trigger location weather
      map.on('click', (e) => {
        const lat = parseFloat(e.latlng.lat.toFixed(4));
        const lon = parseFloat(e.latlng.lng.toFixed(4));
        marker.setLatLng([lat, lon]);
        map.panTo([lat, lon], { animate: true });
        setActiveCoords({ lat, lon });
        setIsUsingGps(false);
        setSelectedPort('custom');
        fetchWeather('custom', { lat, lon });
      });

      mapInstanceRef.current = map;
      markerRef.current = marker;

      // Invalidate size after layout stabilization
      setTimeout(() => {
        map.invalidateSize();
      }, 250);
    }

    return () => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Handle Harbor selection from dropdown or quick-jump buttons
  const handlePortChange = (portId) => {
    setSelectedPort(portId);
    setIsUsingGps(false);

    const port = WEATHER_PORTS.find((p) => p.id === portId);
    if (port) {
      const coords = { lat: port.lat, lon: port.lon };
      setActiveCoords(coords);
      if (mapInstanceRef.current) {
        mapInstanceRef.current.flyTo([port.lat, port.lon], 10, { duration: 1.0 });
      }
      if (markerRef.current) {
        markerRef.current.setLatLng([port.lat, port.lon]);
      }
      fetchWeather(portId, coords);
    }
  };

  // Handle GPS location auto-detection
  const handleUseGps = () => {
    if ('geolocation' in navigator) {
      setIsLoading(true);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const coords = {
            lat: parseFloat(pos.coords.latitude.toFixed(4)),
            lon: parseFloat(pos.coords.longitude.toFixed(4)),
          };
          setActiveCoords(coords);
          setIsUsingGps(true);
          setSelectedPort('gps');
          if (mapInstanceRef.current) {
            mapInstanceRef.current.flyTo([coords.lat, coords.lon], 11, { duration: 1.2 });
          }
          if (markerRef.current) {
            markerRef.current.setLatLng([coords.lat, coords.lon]);
          }
          fetchWeather('gps', coords);
        },
        (err) => {
          console.warn('GPS detection failed, fallback to Cochin Port:', err);
          handlePortChange('kochi');
        },
        { enableHighAccuracy: true, timeout: 8000 }
      );
    } else {
      handlePortChange('kochi');
    }
  };

  const [weatherError, setWeatherError] = useState(null);

  const curr = weatherData?.current || {};
  const tides = weatherData?.tides;
  const safeWindow = weatherData?.safe_window_summary || (weatherError ? '⚠️ Unable to load live marine forecast.' : '⏳ Syncing real-time 12-hour ocean safety window...');
  const portSig = weatherData?.port_danger_signal;
  const cycloneAlert = weatherData?.cyclone_alert;
  const kallakkadalAlert = weatherData?.kallakkadal_surge;
  const locName = weatherData?.location?.name || `Maritime Sector (${activeCoords.lat.toFixed(3)}°N, ${activeCoords.lon.toFixed(3)}°E)`;

  const getWeatherIcon = (cond = '') => {
    const c = cond.toLowerCase();
    if (c.includes('thunder') || c.includes('squall')) return <CloudLightning size={16} style={{ color: '#f87171' }} />;
    if (c.includes('rain') || c.includes('shower') || c.includes('drizzle')) return <CloudRain size={16} style={{ color: '#38bdf8' }} />;
    if (c.includes('clear') || c.includes('sun')) return <Sun size={16} style={{ color: '#facc15' }} />;
    return <CloudSun size={16} style={{ color: '#94a3b8' }} />;
  };

  // Convert wind direction degrees to cardinal compass string
  const degToCompass = (num) => {
    const val = Math.floor((num / 22.5) + 0.5);
    const arr = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
    return arr[val % 16];
  };

  // Estimate Beaufort Force
  const getBeaufortForce = (knots) => {
    if (knots < 1) return { force: 0, desc: 'Calm Sea' };
    if (knots <= 3) return { force: 1, desc: 'Light Air' };
    if (knots <= 6) return { force: 2, desc: 'Light Breeze' };
    if (knots <= 10) return { force: 3, desc: 'Gentle Breeze' };
    if (knots <= 16) return { force: 4, desc: 'Moderate Breeze' };
    if (knots <= 21) return { force: 5, desc: 'Fresh Breeze' };
    if (knots <= 27) return { force: 6, desc: 'Strong Breeze' };
    if (knots <= 33) return { force: 7, desc: 'Near Gale' };
    return { force: 8, desc: 'Gale / Severe Squall' };
  };

  const bft = getBeaufortForce(curr.wind_speed_knots || 15);

  return (
    <div className="weather-dashboard-panel" style={{ padding: '22px 24px', maxWidth: '1480px', margin: '0 auto', color: '#0f172a' }}>
      {/* Top Banner Header */}
      <div
        className="panel-header"
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '12px',
          paddingBottom: '16px',
          borderBottom: '1px solid #e2e8f0',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div
            style={{
              width: '40px',
              height: '40px',
              borderRadius: '10px',
              background: '#eff6ff',
              border: '1px solid #bfdbfe',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <CloudSun size={22} style={{ color: '#0284c7' }} />
          </div>
          <div>
            <h2 style={{ margin: 0, fontSize: '18px', fontWeight: '700', color: '#0f172a', letterSpacing: '-0.2px' }}>
              {t('weatherTitle', 'Marine Meteorological & Disaster Observatory')}
            </h2>
            <span style={{ fontSize: '12.5px', color: '#64748b' }}>
              Real-Time Open-Meteo Waves, IMD Cyclone Tracking &amp; Satellite SST Assimilation
            </span>
          </div>
        </div>

        {/* Live Status Indicators */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              background: '#ecfdf5',
              border: '1px solid #a7f3d0',
              borderRadius: '999px',
              padding: '4px 12px',
              fontSize: '11.5px',
              fontWeight: '700',
              color: '#047857',
            }}
          >
            <span
              style={{
                width: '6px',
                height: '6px',
                borderRadius: '50%',
                background: '#10b981',
              }}
            />
            <span>Live Telemetry Active</span>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              background: '#ffffff',
              border: '1px solid #e2e8f0',
              borderRadius: '8px',
              padding: '5px 10px',
              fontSize: '11.5px',
              color: '#475569',
            }}
          >
            <Clock size={13} style={{ color: '#0284c7' }} />
            <span>Updated: <strong style={{ color: '#0f172a' }}>{lastRefreshedAt || getFormattedNow()}</strong></span>
          </div>

          <button
            type="button"
            onClick={() => fetchWeather(selectedPort, activeCoords)}
            disabled={isLoading}
            title="Refresh ocean weather data"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 12px',
              background: '#ffffff',
              color: '#0284c7',
              border: '1px solid #cbd5e1',
              borderRadius: '8px',
              cursor: 'pointer',
              fontSize: '12px',
              fontWeight: '600',
            }}
          >
            <RefreshCw size={13} className={isLoading ? 'spin-anim' : ''} />
            <span>{isLoading ? 'Syncing...' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* Coastal Harbor Selector & Location HUD Bar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          margin: '16px 0',
          padding: '10px 14px',
          background: '#ffffff',
          border: '1px solid #e2e8f0',
          borderRadius: '12px',
          flexWrap: 'wrap',
          boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flex: 1, minWidth: '300px' }}>
          <Anchor size={18} style={{ color: '#0284c7', flexShrink: 0 }} />
          <span style={{ fontSize: '11.5px', fontWeight: '700', color: '#64748b', textTransform: 'uppercase' }}>
            Station:
          </span>
          <select
            value={selectedPort}
            onChange={(e) => handlePortChange(e.target.value)}
            className="select-input"
            style={{
              flex: 1,
              maxWidth: '320px',
              padding: '7px 12px',
              fontSize: '13px',
              fontWeight: '600',
              background: '#f8fafc',
              color: '#0f172a',
              border: '1px solid #cbd5e1',
              borderRadius: '8px',
              cursor: 'pointer',
            }}
          >
            {WEATHER_PORTS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} — {p.state}
              </option>
            ))}
            {selectedPort === 'custom' && (
              <option value="custom">Selected Map Sea Coordinate</option>
            )}
            {isUsingGps && <option value="gps">Live GPS Detected Location</option>}
          </select>

          <button
            type="button"
            onClick={handleUseGps}
            title="Auto-detect live GPS coordinates and fetch local marine weather"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '7px 14px',
              fontSize: '12px',
              fontWeight: '600',
              background: isUsingGps ? '#059669' : '#0f172a',
              color: '#ffffff',
              border: 'none',
              borderRadius: '8px',
              cursor: 'pointer',
            }}
          >
            <MapPin size={14} />
            <span>{isUsingGps ? 'GPS Position Locked' : 'Detect My Location'}</span>
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          {isLoading && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                background: '#eff6ff',
                border: '1px solid #bfdbfe',
                borderRadius: '8px',
                padding: '5px 10px',
                fontSize: '11.5px',
                color: '#0284c7',
                fontWeight: '600',
              }}
            >
              <RefreshCw size={13} className="spin-icon" />
              <span>Refreshing Telemetry...</span>
            </div>
          )}

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              background: '#f8fafc',
              border: '1px solid #e2e8f0',
              borderRadius: '8px',
              padding: '5px 12px',
            }}
          >
            <Crosshair size={14} style={{ color: '#0284c7' }} />
            <span style={{ fontSize: '12px', fontWeight: '600', color: '#0f172a' }}>
              {locName}
            </span>
            <span
              style={{
                fontSize: '11px',
                color: '#0369a1',
                fontFamily: 'var(--font-mono)',
                background: '#eff6ff',
                padding: '2px 7px',
                borderRadius: '6px',
              }}
            >
              {activeCoords.lat.toFixed(4)}°N, {activeCoords.lon.toFixed(4)}°E
            </span>
          </div>
        </div>
      </div>

      {/* Main 2-Column Responsive Body */}
      <div
        className="weather-main-grid"
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1.45fr) minmax(360px, 1fr)',
          gap: '20px',
          alignItems: 'start',
        }}
      >
        {/* LEFT COLUMN */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          {/* Summary Strip */}
          <div
            style={{
              background: '#ffffff',
              border: '1px solid #e2e8f0',
              borderRadius: '12px',
              padding: '14px 18px',
              boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))',
              gap: '14px',
              alignItems: 'center',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div
                style={{
                  width: '38px',
                  height: '38px',
                  borderRadius: '10px',
                  background: '#eff6ff',
                  border: '1px solid #bfdbfe',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0,
                }}
              >
                <Compass size={18} style={{ color: '#0284c7' }} />
              </div>
              <div style={{ minWidth: 0 }}>
                <span style={{ fontSize: '10px', fontWeight: '700', color: '#64748b', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  TARGET OFFING
                </span>
                <div style={{ fontSize: '13.5px', fontWeight: '700', color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {locName}
                </div>
                <span style={{ fontSize: '11px', color: '#0284c7', fontFamily: 'var(--font-mono)' }}>
                  {activeCoords.lat.toFixed(4)}°N, {activeCoords.lon.toFixed(4)}°E
                </span>
              </div>
            </div>

            <div style={{ borderLeft: '1px solid #e2e8f0', paddingLeft: '14px' }}>
              <span style={{ fontSize: '10px', fontWeight: '700', color: '#64748b', textTransform: 'uppercase' }}>
                SIGNIFICANT SEA STATE
              </span>
              <div style={{ fontSize: '14px', fontWeight: '700', color: '#0284c7', marginTop: '2px', fontFamily: 'var(--font-mono)' }}>
                {curr.wave_height_meters ?? '—'} m <span style={{ fontSize: '11px', color: '#64748b', fontWeight: '500', fontFamily: 'var(--font-sans)' }}>({curr.wave_height_meters == null ? 'Syncing' : curr.wave_height_meters < 1.3 ? 'Slight/Smooth' : curr.wave_height_meters < 2.0 ? 'Moderate Sea' : 'Rough Sea'})</span>
              </div>
              <span style={{ fontSize: '11px', color: '#475569' }}>
                Swell {curr.swell_wave_height_meters ?? '—'}m · Period {curr.wave_period_seconds ?? '—'}s
              </span>
            </div>

            <div style={{ borderLeft: '1px solid #e2e8f0', paddingLeft: '14px' }}>
              <span style={{ fontSize: '10px', fontWeight: '700', color: '#64748b', textTransform: 'uppercase' }}>
                SURFACE 10M WIND
              </span>
              <div style={{ fontSize: '14px', fontWeight: '700', color: '#0f172a', marginTop: '2px', fontFamily: 'var(--font-mono)' }}>
                {curr.wind_speed_knots ?? '—'} kt <span style={{ fontSize: '11.5px', color: '#0284c7' }}>{curr.wind_direction_deg != null ? degToCompass(curr.wind_direction_deg) : '—'}</span>
              </div>
              <span style={{ fontSize: '11px', color: '#475569' }}>
                Gusts {curr.wind_gusts_knots ?? '—'} kt · Beaufort {curr.wind_speed_knots != null ? bft.force : '—'}
              </span>
            </div>

            <div style={{ borderLeft: '1px solid #e2e8f0', paddingLeft: '14px' }}>
              <span style={{ fontSize: '10px', fontWeight: '700', color: '#64748b', textTransform: 'uppercase' }}>
                SST &amp; PRESSURE
              </span>
              <div style={{ fontSize: '14px', fontWeight: '700', color: '#0d9488', marginTop: '2px', fontFamily: 'var(--font-mono)' }}>
                {curr.sst_celsius ?? '—'}°C <span style={{ fontSize: '11.5px', color: '#475569', marginLeft: '6px' }}>{curr.surface_pressure_hpa ?? '—'} hPa</span>
              </div>
              <span style={{ fontSize: '11px', color: '#475569' }}>
                {tides ? `${tides.tidal_trend} (${tides.current_tide_height_m}m MSL)` : 'Syncing tidal gauge...'}
              </span>
            </div>
          </div>

          {/* Next 12-Hour Forecast Section + Dual Curve */}
          <div
            className="forecast-timeline-section"
            style={{
              background: '#ffffff',
              border: '1px solid #e2e8f0',
              borderRadius: '12px',
              padding: '16px',
              boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: '12px',
                flexWrap: 'wrap',
                gap: '8px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Clock size={17} style={{ color: '#0284c7' }} />
                <h3 style={{ margin: 0, fontSize: '14.5px', fontWeight: '700', color: '#0f172a' }}>
                  12-Hour Wave &amp; Wind Forecast
                </h3>
              </div>
              <span
                style={{
                  fontSize: '11px',
                  color: '#0369a1',
                  background: '#eff6ff',
                  padding: '3px 9px',
                  borderRadius: '999px',
                  border: '1px solid #bfdbfe',
                  fontWeight: '600',
                }}
              >
                Solid = Wave (m) · Dashed = Wind (kts)
              </span>
            </div>

            <div
              style={{
                background: '#f0f9ff',
                border: '1px solid #bae6fd',
                borderRadius: '8px',
                padding: '10px 14px',
                fontSize: '12.5px',
                color: '#0c4a6e',
                lineHeight: 1.5,
                marginBottom: '12px',
              }}
            >
              {safeWindow}
            </div>

            <HourlyForecastSvgChart timeline={timeline12h} />

            {/* 12 Hourly Forecast Strip */}
            <div
              className="hourly-forecast-strip"
              style={{
                display: 'flex',
                gap: '10px',
                overflowX: 'auto',
                paddingBottom: '8px',
              }}
            >
              {timeline12h.length === 0 ? (
                <div style={{ padding: '20px', color: '#64748b', fontSize: '12px', textAlign: 'center', width: '100%' }}>
                  Loading 12-hour high-resolution marine forecast...
                </div>
              ) : (
                timeline12h.map((h, idx) => {
                  const isUnsafe = h.safety_level === 'UNSAFE' || h.wave_height_m >= 2.4;
                  const isCaution = h.safety_level === 'CAUTION' || (h.wave_height_m >= 1.7 && h.wave_height_m < 2.4);
                  const badgeColor = isUnsafe ? '#b91c1c' : isCaution ? '#b45309' : '#047857';
                  const badgeBg = isUnsafe ? '#fef2f2' : isCaution ? '#fffbeb' : '#ecfdf5';

                  return (
                    <div
                      key={idx}
                      className="hourly-card"
                      style={{
                        minWidth: '112px',
                        background: '#f8fafc',
                        border: `1px solid ${isUnsafe ? '#fecaca' : isCaution ? '#fde68a' : '#e2e8f0'}`,
                        borderRadius: '10px',
                        padding: '10px 8px',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        gap: '6px',
                        textAlign: 'center',
                      }}
                    >
                      <span
                        style={{
                          fontSize: '11.5px',
                          fontWeight: '700',
                          color: idx === 0 ? '#0284c7' : '#334155',
                        }}
                      >
                        {h.hour_display || (idx === 0 ? 'Now' : `+${idx}h`)}
                      </span>

                      <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                        {getWeatherIcon(h.weather_condition)}
                        <span style={{ fontSize: '10.5px', color: '#64748b', maxWidth: '72px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {h.weather_condition?.split(' ')[0] || 'Clear'}
                        </span>
                      </div>

                      <div
                        style={{
                          fontSize: '12px',
                          fontWeight: '700',
                          color: badgeColor,
                          background: badgeBg,
                          padding: '3px 6px',
                          borderRadius: '6px',
                          width: '100%',
                          fontFamily: 'var(--font-mono)',
                        }}
                      >
                        {h.wave_height_m}m
                      </div>

                      <div style={{ fontSize: '11px', color: '#334155', display: 'flex', alignItems: 'center', gap: '3px', fontFamily: 'var(--font-mono)' }}>
                        <Wind size={11} style={{ color: '#0284c7' }} />
                        <span>{h.wind_speed_kts}kt</span>
                        <span style={{ color: '#64748b', fontSize: '10px' }}>{h.wind_cardinal || 'SW'}</span>
                      </div>

                      <span style={{ fontSize: '9.5px', color: '#64748b' }}>
                        Swl {h.swell_wave_height_m || h.wave_height_m}m · {h.wave_period_s || 7}s
                      </span>

                      {h.wave_height_m > 2.2 ? (
                        <span style={{ fontSize: '9.5px', color: '#dc2626', fontWeight: '700' }}>
                          Shelter Advised
                        </span>
                      ) : h.wave_height_m > 1.65 ? (
                        <span style={{ fontSize: '9.5px', color: '#d97706', fontWeight: '700' }}>
                          Caution Swell
                        </span>
                      ) : null}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Primary Marine Telemetry KPI Grid */}
          <div
            className="weather-kpi-grid"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(225px, 1fr))',
              gap: '12px',
            }}
          >
            {/* 10M Surface Wind + SVG Compass Dial */}
            <div className="kpi-card" style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px', boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)' }}>
              <div className="kpi-top" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                <span className="kpi-lbl" style={{ fontSize: '11px', fontWeight: '700', color: '#64748b' }}>10M SURFACE WIND</span>
                <Wind size={16} style={{ color: '#0284c7' }} />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                <div>
                  <div className="kpi-val-row" style={{ display: 'flex', alignItems: 'baseline', gap: '6px', marginBottom: '4px' }}>
                    <span className="kpi-val" style={{ fontSize: '26px', fontWeight: '800', color: '#0f172a', fontFamily: 'var(--font-mono)' }}>
                      {curr.wind_speed_knots ?? '—'}
                    </span>
                    <span className="kpi-unit" style={{ fontSize: '13px', color: '#64748b', fontWeight: '600' }}>knots</span>
                  </div>
                  <span className="kpi-sub" style={{ fontSize: '11.5px', color: '#475569' }}>
                    Gusts {curr.wind_gusts_knots ?? '—'} kt · {curr.wind_direction_deg != null ? `${degToCompass(curr.wind_direction_deg)} (${curr.wind_direction_deg}°)` : '—'}
                  </span>
                </div>
                <WindCompassDial deg={curr.wind_direction_deg} />
              </div>
              <div style={{ marginTop: '6px', fontSize: '11px', color: '#0284c7', fontWeight: '600' }}>
                {curr.wind_speed_knots != null ? `Beaufort Force ${bft.force} (${bft.desc})` : 'Syncing Beaufort state...'}
              </div>
            </div>

            {/* Significant Wave Height + Mini SVG Sparkline */}
            <div className="kpi-card" style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px', boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)' }}>
              <div className="kpi-top" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                <span className="kpi-lbl" style={{ fontSize: '11px', fontWeight: '700', color: '#64748b' }}>SIGNIFICANT WAVE HEIGHT</span>
                <Waves size={16} style={{ color: '#0284c7' }} />
              </div>
              <div className="kpi-val-row" style={{ display: 'flex', alignItems: 'baseline', gap: '6px', marginBottom: '2px' }}>
                <span className="kpi-val" style={{ fontSize: '26px', fontWeight: '800', color: '#0284c7', fontFamily: 'var(--font-mono)' }}>
                  {curr.wave_height_meters ?? '—'}
                </span>
                <span className="kpi-unit" style={{ fontSize: '13px', color: '#64748b', fontWeight: '600' }}>meters</span>
              </div>
              <span className="kpi-sub" style={{ fontSize: '11.5px', color: '#475569' }}>
                Swell {curr.swell_wave_height_meters ?? '—'}m · Period {curr.wave_period_seconds ?? '—'}s
              </span>
              <MiniWaveSparkline timeline={timeline12h} />
            </div>

            {/* Sea Surface Temp (SST) */}
            <div className="kpi-card" style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px', boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)' }}>
              <div className="kpi-top" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span className="kpi-lbl" style={{ fontSize: '11px', fontWeight: '700', color: '#64748b' }}>SEA SURFACE TEMP (SST)</span>
                <Thermometer size={16} style={{ color: '#0d9488' }} />
              </div>
              <div className="kpi-val-row" style={{ display: 'flex', alignItems: 'baseline', gap: '6px', marginBottom: '4px' }}>
                <span className="kpi-val" style={{ fontSize: '26px', fontWeight: '800', color: '#0d9488', fontFamily: 'var(--font-mono)' }}>
                  {curr.sst_celsius ?? '—'}
                </span>
                <span className="kpi-unit" style={{ fontSize: '13px', color: '#64748b', fontWeight: '600' }}>°C</span>
              </div>
              <span className="kpi-sub" style={{ fontSize: '11.5px', color: '#475569' }}>
                Air Temp: {curr.temperature_celsius != null ? `${curr.temperature_celsius}°C` : '—'}
              </span>
              <div style={{ marginTop: '6px', fontSize: '11px', color: '#64748b' }}>
                {weatherData?.data_provenance?.satellite_sst || 'Open-Meteo Marine SST'}
              </div>
            </div>

            {/* Barometric Pressure */}
            <div className="kpi-card" style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px', boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)' }}>
              <div className="kpi-top" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span className="kpi-lbl" style={{ fontSize: '11px', fontWeight: '700', color: '#64748b' }}>BAROMETRIC PRESSURE</span>
                <Gauge size={16} style={{ color: '#d97706' }} />
              </div>
              <div className="kpi-val-row" style={{ display: 'flex', alignItems: 'baseline', gap: '6px', marginBottom: '4px' }}>
                <span className="kpi-val" style={{ fontSize: '26px', fontWeight: '800', color: '#0f172a', fontFamily: 'var(--font-mono)' }}>
                  {curr.surface_pressure_hpa ?? '—'}
                </span>
                <span className="kpi-unit" style={{ fontSize: '13px', color: '#64748b', fontWeight: '600' }}>hPa</span>
              </div>
              <span className="kpi-sub" style={{ fontSize: '11.5px', color: '#475569' }}>
                {curr.surface_pressure_hpa != null && curr.surface_pressure_hpa < 1005 ? 'Low Pressure / Squall Watch' : 'Normal Atmospheric Pressure'}
              </span>
              <div style={{ marginTop: '6px', fontSize: '11px', color: '#64748b' }}>
                Trend: {curr.pressure_trend || '—'}
              </div>
            </div>

            {/* Optical Visibility */}
            <div className="kpi-card" style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px', boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)' }}>
              <div className="kpi-top" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span className="kpi-lbl" style={{ fontSize: '11px', fontWeight: '700', color: '#64748b' }}>OPTICAL VISIBILITY</span>
                <Eye size={16} style={{ color: '#0284c7' }} />
              </div>
              <div className="kpi-val-row" style={{ display: 'flex', alignItems: 'baseline', gap: '6px', marginBottom: '4px' }}>
                <span className="kpi-val" style={{ fontSize: '26px', fontWeight: '800', color: '#0f172a', fontFamily: 'var(--font-mono)' }}>
                  {curr.visibility_nm ?? '—'}
                </span>
                <span className="kpi-unit" style={{ fontSize: '13px', color: '#64748b', fontWeight: '600' }}>NM</span>
              </div>
              <span className="kpi-sub" style={{ fontSize: '11.5px', color: '#475569', fontWeight: '600' }}>
                {curr.visibility_nm != null
                  ? `${curr.visibility_nm} NM (${curr.visibility_nm >= 5 ? 'Good Horizon Clarity' : curr.visibility_nm >= 2 ? 'Moderate Haze' : 'Low Visibility / Fog'})`
                  : 'Syncing visibility...'}
              </span>
              <div style={{ marginTop: '6px', fontSize: '11px', color: '#64748b' }}>
                {curr.visibility_km != null ? `${curr.visibility_km} km optical range` : 'Horizontal visibility'}
              </div>
            </div>

            {/* Coastal Tidal Harmonic */}
            <div className="kpi-card" style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px', boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)' }}>
              <div className="kpi-top" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                <span className="kpi-lbl" style={{ fontSize: '11px', fontWeight: '700', color: '#64748b' }}>COASTAL TIDAL HARMONIC</span>
                <Compass size={16} style={{ color: '#059669' }} />
              </div>
              <div className="kpi-val-row" style={{ display: 'flex', alignItems: 'baseline', gap: '6px', marginBottom: '4px' }}>
                <span className="kpi-val" style={{ fontSize: '19px', fontWeight: '800', color: '#059669', fontFamily: 'var(--font-mono)' }}>
                  {tides?.tidal_trend || '—'}
                </span>
                <span className="kpi-unit" style={{ fontSize: '12px', color: '#64748b', fontWeight: '600' }}>
                  ({tides?.current_tide_height_m != null ? `${tides.current_tide_height_m}m` : '—'} MSL)
                </span>
              </div>
              <span className="kpi-sub" style={{ fontSize: '11.5px', color: '#475569' }}>
                High: {tides?.next_high_tide || '—'} · Low: {tides?.next_low_tide || '—'}
              </span>
              <div style={{ marginTop: '6px', fontSize: '11px', color: '#64748b' }}>
                {tides?.datum || 'Chart Datum / Sea Level Height'}
              </div>
            </div>
          </div>
        </div>

        {/* RIGHT COLUMN: Interactive Ocean Leaflet Mini-Map Box */}
        <div
          style={{
            background: '#ffffff',
            border: '1px solid #e2e8f0',
            borderRadius: '12px',
            padding: '16px',
            boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
            display: 'flex',
            flexDirection: 'column',
            gap: '12px',
            position: 'sticky',
            top: '20px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Navigation size={17} style={{ color: '#0284c7' }} />
              <h3 style={{ margin: 0, fontSize: '14.5px', fontWeight: '700', color: '#0f172a' }}>
                Ocean Location Radar
              </h3>
            </div>
            <span
              style={{
                fontSize: '11px',
                fontWeight: '600',
                background: '#eff6ff',
                color: '#0369a1',
                padding: '3px 9px',
                borderRadius: '999px',
                border: '1px solid #bfdbfe',
              }}
            >
              Click / Drag Pin
            </span>
          </div>

          <p style={{ margin: 0, fontSize: '12px', color: '#64748b', lineHeight: '1.45' }}>
            Click anywhere on the map or drag the pin to query real-time weather &amp; 12-hour forecast at that sea coordinate.
          </p>

          <div
            style={{
              position: 'relative',
              width: '100%',
              height: '420px',
              borderRadius: '10px',
              overflow: 'hidden',
              border: '1px solid #cbd5e1',
            }}
          >
            <div
              ref={miniMapContainerRef}
              style={{
                width: '100%',
                height: '100%',
                background: '#090d16',
              }}
            />

            <div
              style={{
                position: 'absolute',
                bottom: '10px',
                left: '10px',
                zIndex: 500,
                background: 'rgba(255, 255, 255, 0.94)',
                backdropFilter: 'blur(6px)',
                border: '1px solid #cbd5e1',
                borderRadius: '8px',
                padding: '6px 10px',
                fontSize: '11px',
                color: '#0f172a',
                boxShadow: '0 2px 8px rgba(15, 23, 42, 0.14)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <span style={{ fontFamily: 'var(--font-mono)', fontWeight: '700' }}>
                  {activeCoords.lat.toFixed(4)}°N, {activeCoords.lon.toFixed(4)}°E
                </span>
                {isLoading && (
                  <span style={{ fontSize: '10px', color: '#0284c7', fontWeight: '700' }}>
                    [Updating...]
                  </span>
                )}
              </div>
              <span style={{ fontSize: '10.5px', color: '#64748b' }}>
                {locName}
              </span>
            </div>
          </div>

          <div>
            <span style={{ fontSize: '11px', fontWeight: '700', color: '#64748b', textTransform: 'uppercase', display: 'block', marginBottom: '6px' }}>
              Quick Harbor Jump:
            </span>
            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
              {WEATHER_PORTS.slice(0, 8).map((p) => {
                const isActive = selectedPort === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handlePortChange(p.id)}
                    style={{
                      fontSize: '11.5px',
                      fontWeight: '600',
                      padding: '4px 10px',
                      background: isActive ? '#0284c7' : '#f8fafc',
                      color: isActive ? '#ffffff' : '#334155',
                      border: `1px solid ${isActive ? '#0284c7' : '#cbd5e1'}`,
                      borderRadius: '6px',
                      cursor: 'pointer',
                    }}
                  >
                    {p.name.split(' ')[0]}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
