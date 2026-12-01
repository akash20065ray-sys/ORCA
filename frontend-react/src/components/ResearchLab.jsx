import React, { useState, useEffect, useCallback } from 'react';
import {
  FlaskConical,
  RefreshCw,
  Download,
  Thermometer,
  Compass,
  Cpu,
  ShieldCheck,
  Play,
  Activity,
  Waves,
  FileJson,
  Info,
} from 'lucide-react';

const LAB_PORTS = [
  { id: 'kochi', name: 'Cochin Port (Kochi, Kerala)' },
  { id: 'mumbai', name: 'Mumbai Harbour (Maharashtra)' },
  { id: 'goa', name: 'Mormugao Port (Goa)' },
  { id: 'chennai', name: 'Chennai Port (Tamil Nadu)' },
  { id: 'visakhapatnam', name: 'Visakhapatnam Port (Andhra)' },
  { id: 'veraval', name: 'Veraval Port (Gujarat)' },
  { id: 'tuticorin', name: 'Tuticorin Port (Gulf of Mannar)' },
  { id: 'kandla', name: 'Kandla Port (Gujarat)' },
  { id: 'colombo', name: 'Colombo Port (Sri Lanka)' },
];

function downloadBlob(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function toCSV(headers, rows) {
  const esc = (v) => {
    const s = v == null ? '' : String(v);
    return s.includes(',') || s.includes('"') || s.includes('\n')
      ? `"${s.replace(/"/g, '""')}"`
      : s;
  };
  return [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n');
}

function OceanDualChart({ series, baselineSst }) {
  if (!series || series.length === 0) return null;
  const W = 760;
  const H = 265;
  const padL = 52;
  const padR = 54;
  const padT = 22;
  const padB = 36;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const ssts = series.map((d) => d.sst_mean_c).filter((v) => v != null);
  const chls = series.map((d) => d.chlorophyll_mg_m3).filter((v) => v != null);
  const allSstVals = [...ssts, ...(baselineSst != null ? [baselineSst] : [])];
  const minSst = allSstVals.length ? Math.floor((Math.min(...allSstVals) - 0.6) * 10) / 10 : 25;
  const maxSst = allSstVals.length ? Math.ceil((Math.max(...allSstVals) + 0.6) * 10) / 10 : 32;
  const maxChl = chls.length ? Math.max(2.0, Math.ceil(Math.max(...chls) * 1.25 * 10) / 10) : 3.0;

  const xAt = (idx) =>
    series.length <= 1 ? padL + plotW / 2 : padL + (idx / (series.length - 1)) * plotW;
  const ySst = (val) =>
    padT + plotH - ((val - minSst) / Math.max(0.2, maxSst - minSst)) * plotH;
  const yChl = (val) => padT + plotH - (val / Math.max(0.2, maxChl)) * plotH;

  const sstPts = series
    .map((d, i) => (d.sst_mean_c != null ? `${xAt(i).toFixed(1)},${ySst(d.sst_mean_c).toFixed(1)}` : null))
    .filter(Boolean)
    .join(' ');

  const barWidth = Math.max(14, Math.min(34, (plotW / Math.max(series.length, 4)) * 0.42));

  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', background: '#f8fafc', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
      {[0, 0.25, 0.5, 0.75, 1].map((t, i) => {
        const y = padT + t * plotH;
        const sstTick = (maxSst - t * (maxSst - minSst)).toFixed(1);
        const chlTick = ((1 - t) * maxChl).toFixed(2);
        return (
          <g key={i}>
            <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#e2e8f0" strokeDasharray="3 3" />
            <text x={padL - 6} y={y + 4} textAnchor="end" fill="#0284c7" fontSize="10" fontWeight="600">{sstTick}°</text>
            <text x={W - padR + 6} y={y + 4} textAnchor="start" fill="#0d9488" fontSize="10" fontWeight="600">{chlTick}</text>
          </g>
        );
      })}

      {baselineSst != null && (
        <g>
          <line
            x1={padL}
            y1={ySst(baselineSst)}
            x2={W - padR}
            y2={ySst(baselineSst)}
            stroke="#94a3b8"
            strokeWidth="1.3"
            strokeDasharray="5 4"
          />
          <text x={padL + 8} y={ySst(baselineSst) - 5} fill="#475569" fontSize="9.5" fontWeight="600">
            Seasonal Baseline ({baselineSst}°C)
          </text>
        </g>
      )}

      {series.map((d, i) => {
        if (d.chlorophyll_mg_m3 == null) return null;
        const x = xAt(i) - barWidth / 2;
        const y = yChl(d.chlorophyll_mg_m3);
        const h = padT + plotH - y;
        return (
          <g key={`bar-${d.date}`}>
            <rect
              x={x}
              y={y}
              width={barWidth}
              height={Math.max(3, h)}
              rx="4"
              fill={d.upwelling_flag ? 'rgba(13, 148, 136, 0.45)' : 'rgba(13, 148, 136, 0.22)'}
              stroke="#0d9488"
              strokeWidth="1"
            />
            <text x={xAt(i)} y={y - 4} textAnchor="middle" fill="#0f766e" fontSize="9" fontWeight="700">
              {d.chlorophyll_mg_m3}
            </text>
          </g>
        );
      })}

      {sstPts && (
        <polyline
          fill="none"
          stroke="#0284c7"
          strokeWidth="2.6"
          strokeLinejoin="round"
          points={sstPts}
        />
      )}
      {series.map((d, i) => {
        if (d.sst_mean_c == null) return null;
        const cx = xAt(i);
        const cy = ySst(d.sst_mean_c);
        return (
          <g key={`pt-${d.date}`}>
            <circle
              cx={cx}
              cy={cy}
              r={d.marine_heatwave_flag ? 5.5 : 4}
              fill={d.marine_heatwave_flag ? '#dc2626' : '#0284c7'}
              stroke="#ffffff"
              strokeWidth="1.8"
            />
            <text x={cx} y={cy - 9} textAnchor="middle" fill="#0369a1" fontSize="9.5" fontWeight="700">
              {d.sst_mean_c}°
            </text>
            <text x={cx} y={H - 12} textAnchor="middle" fill="#64748b" fontSize="9.5" fontWeight="500">
              {d.date.slice(5)}
            </text>
          </g>
        );
      })}

      <text x={14} y={padT + plotH / 2} transform={`rotate(-90 14 ${padT + plotH / 2})`} textAnchor="middle" fill="#0284c7" fontSize="10" fontWeight="700">
        SST (°C)
      </text>
      <text x={W - 12} y={padT + plotH / 2} transform={`rotate(90 ${W - 12} ${padT + plotH / 2})`} textAnchor="middle" fill="#0d9488" fontSize="10" fontWeight="700">
        Chl-a (mg/m³)
      </text>
    </svg>
  );
}

function WaypointPhysicsChart({ alphaWps, bravoWps }) {
  const listA = alphaWps || [];
  const listB = bravoWps || [];
  if (listA.length === 0 && listB.length === 0) return null;

  const W = 740;
  const H = 225;
  const padL = 48;
  const padR = 36;
  const padT = 20;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const maxDist = Math.max(
    1,
    ...(listA.map((w) => w.cumulative_distance_nm || 0)),
    ...(listB.map((w) => w.cumulative_distance_nm || 0))
  );
  const allWaves = [...listA, ...listB].map((w) => w.wave_height_m || 0);
  const maxWave = Math.max(2.0, Math.ceil(Math.max(...allWaves) * 1.25 * 10) / 10);

  const xAt = (nm) => padL + (nm / maxDist) * plotW;
  const yWave = (m) => padT + plotH - (m / maxWave) * plotH;

  const ptsA = listA.map((w) => `${xAt(w.cumulative_distance_nm).toFixed(1)},${yWave(w.wave_height_m).toFixed(1)}`).join(' ');
  const ptsB = listB.map((w) => `${xAt(w.cumulative_distance_nm).toFixed(1)},${yWave(w.wave_height_m).toFixed(1)}`).join(' ');

  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: 'auto', background: '#f8fafc', borderRadius: '10px', border: '1px solid #e2e8f0' }}>
      {[0, 0.25, 0.5, 0.75, 1].map((t, i) => {
        const y = padT + t * plotH;
        const tick = ((1 - t) * maxWave).toFixed(2);
        return (
          <g key={i}>
            <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#e2e8f0" strokeDasharray="3 3" />
            <text x={padL - 6} y={y + 4} textAnchor="end" fill="#0284c7" fontSize="10" fontWeight="600">{tick}m</text>
          </g>
        );
      })}
      {ptsA && <polyline fill="none" stroke="#0284c7" strokeWidth="2.5" points={ptsA} />}
      {ptsB && <polyline fill="none" stroke="#0d9488" strokeWidth="2.5" strokeDasharray="5 3" points={ptsB} />}

      {listA.map((w, i) => (
        <g key={`wa-${i}`}>
          <circle cx={xAt(w.cumulative_distance_nm)} cy={yWave(w.wave_height_m)} r="4" fill="#0284c7" stroke="#ffffff" strokeWidth="1.5" />
          <text x={xAt(w.cumulative_distance_nm)} y={H - 10} textAnchor="middle" fill="#64748b" fontSize="9.5">
            {Math.round(w.cumulative_distance_nm)} NM
          </text>
        </g>
      ))}
      {listB.map((w, i) => (
        <circle key={`wb-${i}`} cx={xAt(w.cumulative_distance_nm)} cy={yWave(w.wave_height_m)} r="3.5" fill="#0d9488" stroke="#ffffff" strokeWidth="1.5" />
      ))}

      <text x={14} y={padT + plotH / 2} transform={`rotate(-90 14 ${padT + plotH / 2})`} textAnchor="middle" fill="#0284c7" fontSize="10" fontWeight="700">
        Wave Ht (m)
      </text>
    </svg>
  );
}

export default function ResearchLab() {
  const [section, setSection] = useState('ocean');

  const [oceanPort, setOceanPort] = useState('kochi');
  const [oceanData, setOceanData] = useState(null);
  const [oceanLoading, setOceanLoading] = useState(false);
  const [oceanError, setOceanError] = useState(null);

  const [origPort, setOrigPort] = useState('mumbai');
  const [destPort, setDestPort] = useState('goa');
  const [speedKts, setSpeedKts] = useState(12);
  const [routeData, setRouteData] = useState(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeError, setRouteError] = useState(null);

  const [recentTraces, setRecentTraces] = useState([]);
  const [benchData, setBenchData] = useState(null);
  const [benchLoading, setBenchLoading] = useState(false);
  const [benchError, setBenchError] = useState(null);

  const loadOceanSeries = useCallback(async (portId) => {
    setOceanLoading(true);
    setOceanError(null);
    try {
      const res = await fetch(`/api/research/ocean-timeseries?port=${encodeURIComponent(portId)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setOceanData(await res.json());
    } catch {
      setOceanError('Failed to fetch live 7-day oceanographic series.');
    } finally {
      setOceanLoading(false);
    }
  }, []);

  const loadRouteAblation = useCallback(async (o, d, spd) => {
    setRouteLoading(true);
    setRouteError(null);
    try {
      const res = await fetch(`/api/research/route-ablation?origin=${encodeURIComponent(o)}&destination=${encodeURIComponent(d)}&vessel_speed_knots=${spd}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setRouteData(await res.json());
    } catch {
      setRouteError('Failed to execute live route physics ablation.');
    } finally {
      setRouteLoading(false);
    }
  }, []);

  const loadRecentTraces = useCallback(async () => {
    try {
      const res = await fetch('/api/research/agent-telemetry');
      if (res.ok) {
        const data = await res.json();
        setRecentTraces(data.traces || []);
      }
    } catch {
      // ignore
    }
  }, []);

  const runLiveBenchmark = async () => {
    setBenchLoading(true);
    setBenchError(null);
    try {
      const res = await fetch('/api/research/run-benchmark', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ include_multilingual: true }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setBenchData(data);
      loadRecentTraces();
    } catch {
      setBenchError('Benchmark execution failed or timed out.');
    } finally {
      setBenchLoading(false);
    }
  };

  useEffect(() => {
    loadOceanSeries(oceanPort);
  }, [oceanPort, loadOceanSeries]);

  useEffect(() => {
    loadRouteAblation(origPort, destPort, speedKts);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    loadRecentTraces();
  }, [loadRecentTraces]);

  const exportOceanCSV = () => {
    if (!oceanData?.series) return;
    const headers = [
      'date', 'location', 'sst_mean_c', 'sst_min_c', 'sst_max_c',
      'sst_anomaly_vs_7d_c', 'sst_anomaly_vs_climatology_c',
      'chlorophyll_mg_m3', 'is_live_chlorophyll', 'wave_height_max_m',
      'current_speed_kts', 'marine_heatwave_flag', 'upwelling_flag'
    ];
    const rows = oceanData.series.map((s) => [
      s.date, oceanData.location_name, s.sst_mean_c, s.sst_min_c, s.sst_max_c,
      s.sst_anomaly_vs_7d_c, s.sst_anomaly_vs_climatology_c,
      s.chlorophyll_mg_m3, s.is_live_chlorophyll, s.wave_height_max_m,
      s.current_speed_kts, s.marine_heatwave_flag, s.upwelling_flag
    ]);
    downloadBlob(toCSV(headers, rows), `orca_ocean_7d_${oceanPort}.csv`, 'text/csv');
  };

  const exportRouteCSV = () => {
    if (!routeData) return;
    const headers = [
      'route_id', 'wp_index', 'waypoint_name', 'latitude', 'longitude',
      'segment_distance_nm', 'cumulative_distance_nm', 'wave_height_m',
      'wind_speed_kts', 'bearing_deg', 'hazard_proximity_km', 'is_safe'
    ];
    const rows = [];
    for (const [rid, wps] of [
      ['ROUTE-ALPHA', routeData.route_alpha_waypoints || []],
      ['ROUTE-BRAVO', routeData.route_bravo_waypoints || []],
    ]) {
      wps.forEach((w) => {
        rows.push([
          rid, w.index, w.name, w.latitude, w.longitude,
          w.segment_distance_nm, w.cumulative_distance_nm, w.wave_height_m,
          w.wind_speed_kts, w.bearing_deg, w.hazard_proximity_km, w.is_safe
        ]);
      });
    }
    downloadBlob(toCSV(headers, rows), `orca_route_physics_${origPort}_${destPort}.csv`, 'text/csv');
  };

  const exportBenchmarkJSON = () => {
    if (!benchData) return;
    downloadBlob(JSON.stringify(benchData, null, 2), 'orca_agent_grounding_benchmark.json', 'application/json');
  };

  const exportBenchmarkCSV = () => {
    if (!benchData?.pipeline_runs) return;
    const headers = [
      'label', 'query_id', 'intent', 'detected_language', 'total_time_ms',
      'agents_executed_count', 'grounding_score_pct', 'claims_checked',
      'claims_matched', 'safety_polarity_consistent', 'auto_corrected', 'audit_hash'
    ];
    const rows = benchData.pipeline_runs.map((r) => [
      r.label, r.query_id, r.intent, r.detected_language, r.total_time_ms,
      r.agents_executed_count, r.grounding_score_pct, r.claims_checked,
      r.claims_matched, r.safety_polarity_consistent, r.auto_corrected, r.audit_hash
    ]);
    downloadBlob(toCSV(headers, rows), 'orca_agent_grounding_benchmark.csv', 'text/csv');
  };

  const sSum = oceanData?.summary || {};
  const cardStyle = {
    background: '#ffffff',
    border: '1px solid #e2e8f0',
    borderRadius: '12px',
    boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
  };

  return (
    <div style={{ padding: '22px 24px', maxWidth: '1440px', margin: '0 auto', color: '#0f172a' }}>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px', paddingBottom: '16px', borderBottom: '1px solid #e2e8f0', marginBottom: '18px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div style={{ width: '40px', height: '40px', borderRadius: '10px', background: '#eff6ff', border: '1px solid #bfdbfe', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <FlaskConical size={20} style={{ color: '#0284c7' }} />
          </div>
          <div>
            <h2 style={{ margin: 0, fontSize: '18px', fontWeight: '700', color: '#0f172a' }}>ORCA Marine Science & AI Evaluation Lab</h2>
            <span style={{ fontSize: '12.5px', color: '#64748b' }}>
              Live Satellite Time-Series, Admiralty Route Physics Ablations & LLM Grounding Benchmarks
            </span>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {[
            { id: 'ocean', label: '7-Day SST × Chl-a', icon: <Thermometer size={15} /> },
            { id: 'route', label: 'Route Fuel Physics', icon: <Compass size={15} /> },
            { id: 'agents', label: '8-Agent & Verifier', icon: <Cpu size={15} /> },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSection(tab.id)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '8px 14px',
                borderRadius: '8px',
                border: section === tab.id ? '1px solid #0284c7' : '1px solid #cbd5e1',
                background: section === tab.id ? '#eff6ff' : '#ffffff',
                color: section === tab.id ? '#0369a1' : '#334155',
                fontSize: '12.5px',
                fontWeight: '600',
                cursor: 'pointer',
              }}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* SECTION 1: 7-DAY SST × CHLOROPHYLL-A & ANOMALY LAB */}
      {section === 'ocean' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div style={{ ...cardStyle, display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', padding: '12px 16px' }}>
            <span style={{ fontSize: '11.5px', fontWeight: '700', color: '#64748b', textTransform: 'uppercase' }}>Coastal Station:</span>
            <select
              value={oceanPort}
              onChange={(e) => setOceanPort(e.target.value)}
              style={{ background: '#f8fafc', color: '#0f172a', border: '1px solid #cbd5e1', borderRadius: '8px', padding: '6px 10px', fontSize: '13px', fontWeight: '500' }}
            >
              {LAB_PORTS.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => loadOceanSeries(oceanPort)}
              disabled={oceanLoading}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '7px 12px', background: '#ffffff', color: '#0284c7', border: '1px solid #cbd5e1', borderRadius: '8px', fontSize: '12.5px', fontWeight: '600', cursor: 'pointer' }}
            >
              <RefreshCw size={13} className={oceanLoading ? 'spin-icon' : ''} />
              <span>{oceanLoading ? 'Syncing Open-Meteo + ERDDAP...' : 'Refresh Live Series'}</span>
            </button>
            <button
              type="button"
              onClick={exportOceanCSV}
              disabled={!oceanData?.series?.length}
              style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '7px 14px', background: '#0f172a', color: '#ffffff', border: 'none', borderRadius: '8px', fontSize: '12.5px', fontWeight: '600', cursor: 'pointer' }}
            >
              <Download size={13} />
              <span>Export Ocean CSV</span>
            </button>
          </div>

          {/* Plain Fisherman Takeaway */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '11px 16px', background: '#f0f9ff', border: '1px solid #bae6fd', borderRadius: '10px', fontSize: '13px', color: '#0c4a6e' }}>
            <Info size={16} style={{ color: '#0284c7', flexShrink: 0 }} />
            <span>
              <strong>Practical Meaning for Local Boats:</strong>{' '}
              {(sSum.marine_heatwave_days ?? 0) > 0
                ? `Surface water is unusually warm (${sSum.latest_anomaly_c >= 0 ? '+' : ''}${sSum.latest_anomaly_c}°C above baseline). Pelagic schools shift deeper; target outer thermal-front edges.`
                : (sSum.upwelling_days ?? 0) > 0
                  ? `Active coastal upwelling (${sSum.upwelling_days} days) with strong Chlorophyll-a (${sSum.peak_chlorophyll_mg_m3} mg/m³) — productive nearshore feeding zone.`
                  : 'Stable coastal ocean regime over the last 7 satellite days; normal seasonal fishing distribution.'}
            </span>
          </div>

          {oceanError && (
            <div style={{ padding: '12px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', color: '#b91c1c', fontSize: '12.5px' }}>
              {oceanError}
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(195px, 1fr))', gap: '12px' }}>
            <div style={{ ...cardStyle, padding: '14px' }}>
              <span style={{ fontSize: '11px', color: '#64748b', fontWeight: '700', textTransform: 'uppercase' }}>7-Day Mean SST</span>
              <div style={{ fontSize: '24px', fontWeight: '800', color: '#0284c7', fontFamily: 'var(--font-mono)', marginTop: '4px' }}>
                {sSum.mean_sst_c != null ? `${sSum.mean_sst_c}°C` : '—'}
              </div>
              <span style={{ fontSize: '11.5px', color: '#64748b' }}>Baseline Ref: {sSum.climatology_baseline_c ?? '—'}°C</span>
            </div>
            <div style={{ ...cardStyle, padding: '14px' }}>
              <span style={{ fontSize: '11px', color: '#64748b', fontWeight: '700', textTransform: 'uppercase' }}>Thermal Anomaly</span>
              <div style={{ fontSize: '24px', fontWeight: '800', color: (sSum.latest_anomaly_c ?? 0) >= 1.2 ? '#dc2626' : '#0f172a', fontFamily: 'var(--font-mono)', marginTop: '4px' }}>
                {sSum.latest_anomaly_c != null ? `${sSum.latest_anomaly_c >= 0 ? '+' : ''}${sSum.latest_anomaly_c}°C` : '—'}
              </div>
              <span style={{ fontSize: '11.5px', color: '#64748b' }}>Heatwave Days (&ge;+1.2°C): {sSum.marine_heatwave_days ?? 0}</span>
            </div>
            <div style={{ ...cardStyle, padding: '14px' }}>
              <span style={{ fontSize: '11px', color: '#64748b', fontWeight: '700', textTransform: 'uppercase' }}>Live Satellite Chl-a</span>
              <div style={{ fontSize: '24px', fontWeight: '800', color: '#0d9488', fontFamily: 'var(--font-mono)', marginTop: '4px' }}>
                {sSum.peak_chlorophyll_mg_m3 != null ? `${sSum.peak_chlorophyll_mg_m3} mg/m³` : 'Cloud Gapped'}
              </div>
              <span style={{ fontSize: '11.5px', color: '#64748b' }}>Valid Days: {sSum.live_chl_days_count ?? 0} · Mean: {sSum.mean_chlorophyll_mg_m3 ?? '—'}</span>
            </div>
            <div style={{ ...cardStyle, padding: '14px' }}>
              <span style={{ fontSize: '11px', color: '#64748b', fontWeight: '700', textTransform: 'uppercase' }}>SST vs Chl-a Pearson r</span>
              <div style={{ fontSize: '24px', fontWeight: '800', color: '#4f46e5', fontFamily: 'var(--font-mono)', marginTop: '4px' }}>
                {sSum.sst_chl_pearson_r != null ? sSum.sst_chl_pearson_r : 'N/A'}
              </div>
              <span style={{ fontSize: '11.5px', color: '#64748b' }}>Upwelling Active: {sSum.upwelling_days ?? 0} days</span>
            </div>
          </div>

          <div style={{ ...cardStyle, padding: '16px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
              <strong style={{ fontSize: '14px', color: '#0f172a' }}>
                Daily Sea Surface Temperature (°C) × Satellite Chlorophyll-a (mg/m³)
              </strong>
              <span style={{ fontSize: '11.5px', color: '#64748b' }}>
                {oceanData?.sources?.sst_waves_currents} · {oceanData?.sources?.chlorophyll}
              </span>
            </div>
            <OceanDualChart series={oceanData?.series} baselineSst={sSum.climatology_baseline_c} />
          </div>

          {oceanData?.series && (
            <div style={{ ...cardStyle, overflowX: 'auto', padding: '14px' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid #e2e8f0', color: '#64748b', textAlign: 'left' }}>
                    <th style={{ padding: '8px' }}>Date (UTC)</th>
                    <th style={{ padding: '8px' }}>SST Mean (°C)</th>
                    <th style={{ padding: '8px' }}>Min / Max</th>
                    <th style={{ padding: '8px' }}>Anomaly vs Clim.</th>
                    <th style={{ padding: '8px' }}>Chl-a (mg/m³)</th>
                    <th style={{ padding: '8px' }}>Max Wave (m)</th>
                    <th style={{ padding: '8px' }}>Current (kts)</th>
                    <th style={{ padding: '8px' }}>Ocean Regime</th>
                  </tr>
                </thead>
                <tbody>
                  {oceanData.series.map((r) => (
                    <tr key={r.date} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td style={{ padding: '8px', fontFamily: 'var(--font-mono)', color: '#0f172a' }}>{r.date}</td>
                      <td style={{ padding: '8px', color: '#0284c7', fontWeight: '700', fontFamily: 'var(--font-mono)' }}>{r.sst_mean_c ?? '—'}</td>
                      <td style={{ padding: '8px', color: '#64748b' }}>{r.sst_min_c ?? '—'} / {r.sst_max_c ?? '—'}</td>
                      <td style={{ padding: '8px', color: r.marine_heatwave_flag ? '#dc2626' : '#334155', fontWeight: '600' }}>
                        {r.sst_anomaly_vs_climatology_c != null ? `${r.sst_anomaly_vs_climatology_c >= 0 ? '+' : ''}${r.sst_anomaly_vs_climatology_c}°C` : '—'}
                      </td>
                      <td style={{ padding: '8px', color: r.is_live_chlorophyll ? '#0d9488' : '#94a3b8', fontWeight: '600' }}>
                        {r.chlorophyll_mg_m3 != null ? `${r.chlorophyll_mg_m3} (Live)` : 'Cloud/N/A'}
                      </td>
                      <td style={{ padding: '8px' }}>{r.wave_height_max_m ?? '—'}</td>
                      <td style={{ padding: '8px' }}>{r.current_speed_kts ?? '—'}</td>
                      <td style={{ padding: '8px' }}>
                        <span style={{
                          padding: '2px 8px',
                          borderRadius: '999px',
                          fontSize: '11px',
                          fontWeight: '600',
                          background: r.marine_heatwave_flag ? '#fef2f2' : r.upwelling_flag ? '#ecfdf5' : '#f1f5f9',
                          color: r.marine_heatwave_flag ? '#b91c1c' : r.upwelling_flag ? '#047857' : '#475569',
                        }}>
                          {r.marine_heatwave_flag ? 'Heatwave Watch' : r.upwelling_flag ? 'Upwelling Active' : 'Normal Shelf'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* SECTION 2: ROUTE & FUEL PHYSICS PROFILE + CSV EXPORT */}
      {section === 'route' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div style={{ ...cardStyle, display: 'flex', gap: '12px', alignItems: 'center', flexWrap: 'wrap', padding: '12px 16px' }}>
            <label style={{ fontSize: '11.5px', color: '#64748b', fontWeight: '700' }}>
              ORIGIN:
              <select value={origPort} onChange={(e) => setOrigPort(e.target.value)} style={{ marginLeft: '6px', background: '#f8fafc', color: '#0f172a', border: '1px solid #cbd5e1', borderRadius: '8px', padding: '6px 10px' }}>
                {LAB_PORTS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <label style={{ fontSize: '11.5px', color: '#64748b', fontWeight: '700' }}>
              DESTINATION:
              <select value={destPort} onChange={(e) => setDestPort(e.target.value)} style={{ marginLeft: '6px', background: '#f8fafc', color: '#0f172a', border: '1px solid #cbd5e1', borderRadius: '8px', padding: '6px 10px' }}>
                {LAB_PORTS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </label>
            <label style={{ fontSize: '11.5px', color: '#64748b', fontWeight: '700' }}>
              CRUISE SPEED ({speedKts} kts):
              <input type="range" min="6" max="18" step="1" value={speedKts} onChange={(e) => setSpeedKts(Number(e.target.value))} style={{ marginLeft: '8px', verticalAlign: 'middle' }} />
            </label>
            <button
              type="button"
              onClick={() => loadRouteAblation(origPort, destPort, speedKts)}
              disabled={routeLoading}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '7px 14px', background: '#0284c7', color: '#ffffff', border: 'none', borderRadius: '8px', fontSize: '12.5px', fontWeight: '600', cursor: 'pointer' }}
            >
              <Play size={13} />
              <span>{routeLoading ? 'Solving...' : 'Run Route Physics'}</span>
            </button>
            <button
              type="button"
              onClick={exportRouteCSV}
              disabled={!routeData}
              style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '7px 14px', background: '#0f172a', color: '#ffffff', border: 'none', borderRadius: '8px', fontSize: '12.5px', fontWeight: '600', cursor: 'pointer' }}
            >
              <Download size={13} />
              <span>Export Waypoints CSV</span>
            </button>
          </div>

          {routeError && (
            <div style={{ padding: '12px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', color: '#b91c1c', fontSize: '12.5px' }}>
              {routeError}
            </div>
          )}

          {routeData?.ablation_comparison && (
            <div style={{ ...cardStyle, overflowX: 'auto', padding: '16px' }}>
              <div style={{ fontSize: '14px', fontWeight: '700', marginBottom: '12px', color: '#0f172a' }}>
                3-Way Routing Ablation Study (Admiralty Cubic Fuel Law & CO₂ @ {routeData.co2_factor_kg_per_liter} kg/L)
              </div>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid #e2e8f0', color: '#64748b', textAlign: 'left' }}>
                    <th style={{ padding: '8px' }}>Routing Strategy</th>
                    <th style={{ padding: '8px' }}>Distance (NM)</th>
                    <th style={{ padding: '8px' }}>Duration (hrs)</th>
                    <th style={{ padding: '8px' }}>Avg SOG (kts)</th>
                    <th style={{ padding: '8px' }}>Fuel (L)</th>
                    <th style={{ padding: '8px' }}>CO₂ (kg)</th>
                    <th style={{ padding: '8px' }}>Land Hits (5km)</th>
                    <th style={{ padding: '8px' }}>Safety Score</th>
                  </tr>
                </thead>
                <tbody>
                  {routeData.ablation_comparison.map((row) => (
                    <tr key={row.strategy} style={{ borderBottom: '1px solid #f1f5f9' }}>
                      <td style={{ padding: '9px 8px', fontWeight: '600', color: row.navigable ? '#0f172a' : '#b91c1c' }}>{row.strategy}</td>
                      <td style={{ padding: '9px 8px', fontFamily: 'var(--font-mono)' }}>{row.total_distance_nm}</td>
                      <td style={{ padding: '9px 8px', fontFamily: 'var(--font-mono)' }}>{row.estimated_duration_hours}</td>
                      <td style={{ padding: '9px 8px', color: '#0284c7', fontWeight: '600', fontFamily: 'var(--font-mono)' }}>{row.avg_sog_kts}</td>
                      <td style={{ padding: '9px 8px', color: '#b45309', fontWeight: '700', fontFamily: 'var(--font-mono)' }}>{row.fuel_estimate_liters}</td>
                      <td style={{ padding: '9px 8px', fontFamily: 'var(--font-mono)' }}>{row.co2_emissions_kg}</td>
                      <td style={{ padding: '9px 8px', color: row.land_crossing_samples > 0 ? '#dc2626' : '#059669', fontWeight: '700' }}>
                        {row.land_crossing_samples > 0 ? `${row.land_crossing_samples} hits (Unnavigable)` : '0 (Clear)'}
                      </td>
                      <td style={{ padding: '9px 8px', fontWeight: '700', color: row.safety_score >= 70 ? '#059669' : '#dc2626' }}>
                        {row.safety_score}/100
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {routeData && (
            <div style={{ ...cardStyle, padding: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px', flexWrap: 'wrap', gap: '8px' }}>
                <strong style={{ fontSize: '14px', display: 'flex', alignItems: 'center', gap: '6px', color: '#0f172a' }}>
                  <Waves size={16} style={{ color: '#0284c7' }} />
                  <span>Waypoint Live Wave Exposure Profile (Solid Blue = Alpha, Dashed Teal = Bravo)</span>
                </strong>
              </div>
              <WaypointPhysicsChart alphaWps={routeData.route_alpha_waypoints} bravoWps={routeData.route_bravo_waypoints} />
            </div>
          )}
        </div>
      )}

      {/* SECTION 3: 8-AGENT LATENCY & LLM NUMERIC VERIFIER BENCHMARK */}
      {section === 'agents' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div style={{ ...cardStyle, display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', padding: '12px 16px' }}>
            <button
              type="button"
              onClick={runLiveBenchmark}
              disabled={benchLoading}
              style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 16px', background: '#0284c7', color: '#ffffff', border: 'none', borderRadius: '8px', fontSize: '12.5px', fontWeight: '600', cursor: 'pointer' }}
            >
              <Play size={14} />
              <span>{benchLoading ? 'Executing Live 8-Agent Probes & Hallucination Stress Test...' : 'Run Live Benchmark + Hallucination Stress Test'}</span>
            </button>

            {benchData && (
              <div style={{ marginLeft: 'auto', display: 'flex', gap: '8px' }}>
                <button type="button" onClick={exportBenchmarkCSV} style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '7px 12px', background: '#0f172a', color: '#ffffff', border: 'none', borderRadius: '8px', fontSize: '12px', fontWeight: '600', cursor: 'pointer' }}>
                  <Download size={13} />
                  <span>Export Benchmark CSV</span>
                </button>
                <button type="button" onClick={exportBenchmarkJSON} style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '7px 12px', background: '#ffffff', color: '#0284c7', border: '1px solid #cbd5e1', borderRadius: '8px', fontSize: '12px', fontWeight: '600', cursor: 'pointer' }}>
                  <FileJson size={13} />
                  <span>Export JSON</span>
                </button>
              </div>
            )}
          </div>

          {benchError && (
            <div style={{ padding: '12px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', color: '#b91c1c', fontSize: '12.5px' }}>
              {benchError}
            </div>
          )}

          {benchData && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '12px' }}>
                <div style={{ ...cardStyle, padding: '14px' }}>
                  <span style={{ fontSize: '11px', color: '#64748b', fontWeight: '700', textTransform: 'uppercase' }}>Mean Pipeline Latency</span>
                  <div style={{ fontSize: '24px', fontWeight: '800', color: '#0284c7', fontFamily: 'var(--font-mono)', marginTop: '4px' }}>
                    {benchData.live_pipeline_summary?.mean_total_latency_ms} ms
                  </div>
                  <span style={{ fontSize: '11.5px', color: '#64748b' }}>Queries Tested: {benchData.live_pipeline_summary?.queries_tested}</span>
                </div>
                <div style={{ ...cardStyle, padding: '14px' }}>
                  <span style={{ fontSize: '11px', color: '#64748b', fontWeight: '700', textTransform: 'uppercase' }}>Live Grounding Accuracy</span>
                  <div style={{ fontSize: '24px', fontWeight: '800', color: '#059669', fontFamily: 'var(--font-mono)', marginTop: '4px' }}>
                    {benchData.live_pipeline_summary?.mean_grounding_accuracy_pct}%
                  </div>
                  <span style={{ fontSize: '11.5px', color: '#64748b' }}>Deterministic Numeric Gate</span>
                </div>
                <div style={{ ...cardStyle, padding: '14px' }}>
                  <span style={{ fontSize: '11px', color: '#64748b', fontWeight: '700', textTransform: 'uppercase' }}>Hallucination Catch Rate</span>
                  <div style={{ fontSize: '24px', fontWeight: '800', color: '#4f46e5', fontFamily: 'var(--font-mono)', marginTop: '4px' }}>
                    {benchData.hallucination_stress_summary?.detection_rate_pct}%
                  </div>
                  <span style={{ fontSize: '11.5px', color: '#64748b' }}>
                    {benchData.hallucination_stress_summary?.detected_and_corrected} / {benchData.hallucination_stress_summary?.injected_faults} Injected Faults Caught
                  </span>
                </div>
              </div>

              <div style={{ ...cardStyle, padding: '16px' }}>
                <div style={{ fontSize: '14px', fontWeight: '700', marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '6px', color: '#0f172a' }}>
                  <Activity size={16} style={{ color: '#0284c7' }} />
                  <span>Average Latency per Specialized Agent (ms)</span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '9px' }}>
                  {Object.entries(benchData.live_pipeline_summary?.avg_agent_latencies_ms || {}).map(([agent, ms]) => {
                    const maxMs = Math.max(100, ...Object.values(benchData.live_pipeline_summary?.avg_agent_latencies_ms || {}));
                    const widthPct = Math.max(3, Math.min(100, (ms / maxMs) * 100));
                    return (
                      <div key={agent} style={{ display: 'grid', gridTemplateColumns: '240px 1fr 80px', gap: '12px', alignItems: 'center', fontSize: '12.5px' }}>
                        <span style={{ fontFamily: 'var(--font-mono)', color: '#334155' }}>{agent}</span>
                        <div style={{ height: '10px', background: '#f1f5f9', borderRadius: '999px', overflow: 'hidden', border: '1px solid #e2e8f0' }}>
                          <div style={{ width: `${widthPct}%`, height: '100%', background: 'linear-gradient(90deg, #0284c7, #0d9488)', borderRadius: '999px' }} />
                        </div>
                        <span style={{ textAlign: 'right', color: '#0284c7', fontWeight: '700', fontFamily: 'var(--font-mono)' }}>{ms} ms</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div style={{ ...cardStyle, padding: '16px' }}>
                <div style={{ fontSize: '14px', fontWeight: '700', marginBottom: '10px', display: 'flex', alignItems: 'center', gap: '6px', color: '#0f172a' }}>
                  <ShieldCheck size={16} style={{ color: '#059669' }} />
                  <span>Controlled Hallucination-Injection Stress Test Results</span>
                </div>
                {benchData.stress_tests?.map((st) => (
                  <div key={st.probe} style={{ padding: '10px 12px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', marginBottom: '8px', fontSize: '12.5px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                      <strong style={{ color: '#0f172a' }}>{st.probe}</strong>
                      <span style={{ color: st.flagged_hallucination === st.expects_fault ? '#059669' : '#dc2626', fontWeight: '700' }}>
                        {st.expects_fault ? (st.auto_corrected ? 'PASS — Caught & Auto-Corrected' : 'FAIL — Missed') : (st.flagged_hallucination ? 'FAIL — False Positive' : 'PASS — Verified Clean (100%)')}
                      </span>
                    </div>
                    <div style={{ color: '#64748b', marginTop: '4px', fontSize: '11.5px' }}>
                      Pre-Correction Score: {st.pre_correction_score_pct}% · Audit Hash: <code>{st.audit_hash}</code>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}

          <div style={{ ...cardStyle, padding: '16px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
              <strong style={{ fontSize: '14px', color: '#0f172a' }}>Recent Live Chat Pipeline & Grounding Audits ({recentTraces.length})</strong>
              <button type="button" onClick={loadRecentTraces} style={{ padding: '5px 12px', background: '#ffffff', color: '#0284c7', border: '1px solid #cbd5e1', borderRadius: '6px', fontSize: '11.5px', fontWeight: '600', cursor: 'pointer' }}>
                Refresh Log
              </button>
            </div>
            {recentTraces.length === 0 ? (
              <div style={{ padding: '20px', color: '#64748b', fontSize: '12.5px', textAlign: 'center' }}>
                Ask ORCA a question or click &quot;Run Live Benchmark&quot; above to populate real multi-agent grounding traces.
              </div>
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12.5px' }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid #e2e8f0', color: '#64748b', textAlign: 'left' }}>
                      <th style={{ padding: '8px' }}>Query</th>
                      <th style={{ padding: '8px' }}>Intent / Lang</th>
                      <th style={{ padding: '8px' }}>Agents</th>
                      <th style={{ padding: '8px' }}>Latency</th>
                      <th style={{ padding: '8px' }}>Grounding Score</th>
                      <th style={{ padding: '8px' }}>Audit Hash</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recentTraces.slice(0, 12).map((tr) => (
                      <tr key={tr.query_id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                        <td style={{ padding: '8px', maxWidth: '280px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: '#0f172a' }}>{tr.query_text}</td>
                        <td style={{ padding: '8px', color: '#475569' }}>{tr.intent} ({tr.detected_language})</td>
                        <td style={{ padding: '8px' }}>{tr.agents_executed?.length || 0}</td>
                        <td style={{ padding: '8px', color: '#0284c7', fontFamily: 'var(--font-mono)' }}>{tr.processing_time_ms} ms</td>
                        <td style={{ padding: '8px', fontWeight: '700', color: (tr.grounding_audit?.grounding_score_pct ?? 100) >= 95 ? '#059669' : '#b45309' }}>
                          {tr.grounding_audit ? `${tr.grounding_audit.grounding_score_pct}% (${tr.grounding_audit.claims_matched}/${tr.grounding_audit.claims_checked})` : 'Fast-Path'}
                        </td>
                        <td style={{ padding: '8px', fontFamily: 'var(--font-mono)', color: '#4f46e5' }}>
                          {tr.grounding_audit?.audit_hash || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
