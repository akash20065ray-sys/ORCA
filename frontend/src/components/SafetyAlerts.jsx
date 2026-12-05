import React, { useState, useEffect } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { WEATHER_AND_SAFETY_HUBS, groupByState } from '../data/ports';
import {
  Shield,
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  CheckCircle2,
  Anchor,
  Wind,
  Waves,
  Radio,
  ExternalLink,
  MapPin,
  Clock,
  Compass,
} from 'lucide-react';

const IMD_PORT_SIGNALS = [
  {
    signal: 1,
    name: 'Cautionary Signal No. 1',
    day_shape: '⚫ One Black Ball',
    night_light: '⚪ over 🔴 (White over Red)',
    wind_kts: '< 17 kts',
    meaning: 'Distant cyclonic disturbance or low pressure system in ocean. Port is not in immediate danger, but sea state may become squally. Vessels leaving harbor should monitor broadcasts.',
    recommendation: 'Deep-sea craft exercise caution; standard harbor operations continue.',
  },
  {
    signal: 2,
    name: 'Warning Signal No. 2',
    day_shape: '▲ One Black Cone (Apex Up)',
    night_light: '🔴 over ⚪ (Red over White)',
    wind_kts: '17 - 21 kts',
    meaning: 'Disturbance has intensified into depression/cyclonic storm with gale winds. Port not in imminent danger yet, but sea state worsening.',
    recommendation: 'Small craft and non-mechanized artisanal boats advise return to harbor shelter.',
  },
  {
    signal: 3,
    name: 'Local Cautionary Signal No. 3',
    day_shape: '⚫ over ▲ (Ball over Cone Up)',
    night_light: '⚪ over ⚪ (Two White Lights Vertically)',
    wind_kts: '22 - 27 kts',
    meaning: 'Port itself is threatened by squally weather. Heavy gusts and rough seas developing in harbor entrance and coastal approaches.',
    recommendation: 'Total prohibition on artisanal skiffs leaving harbor. Vessels at anchor double moorings.',
  },
  {
    signal: 4,
    name: 'Local Warning Signal No. 4',
    day_shape: '▬ One Black Cylinder',
    night_light: '🔴 over ⚪ ⚪ (Red over Two White)',
    wind_kts: '28 - 33 kts',
    meaning: 'Port threatened by cyclonic storm. Serious danger to vessels in anchorage and offshore.',
    recommendation: 'All fishing activities suspended. Mechanized trawlers must return immediately.',
  },
  {
    signal: 5,
    name: 'Danger Signal No. 5',
    day_shape: '▼ One Black Cone (Apex Down)',
    night_light: '🔴 over 🔴 (Two Red Lights Vertically)',
    wind_kts: '34 - 47 kts',
    meaning: 'Cyclonic storm of slight/moderate intensity expected to cross coast keeping port to the south.',
    recommendation: 'Severe danger. Ships to take inner harbor shelter or proceed to deep-water sea clearance.',
  },
  {
    signal: 6,
    name: 'Danger Signal No. 6',
    day_shape: '▲ One Black Cone (Apex Up)',
    night_light: '🔴 ⚪ 🔴 (White Light between Two Red)',
    wind_kts: '34 - 47 kts',
    meaning: 'Cyclonic storm expected to cross coast keeping port to the north.',
    recommendation: 'High storm surge risk on harbor wharves. Coastal evacuation protocols activated.',
  },
  {
    signal: 7,
    name: 'Danger Signal No. 7',
    day_shape: '▲ over ▼ (Two Cones points together - Hourglass)',
    night_light: '🔴 ⚪ ⚪ 🔴 (Two White between Two Red)',
    wind_kts: '34 - 47 kts',
    meaning: 'Severe cyclonic storm expected to cross directly over or very near the port.',
    recommendation: 'Total harbor shutdown. All personnel evacuated from jetties and open wharves.',
  },
  {
    signal: 8,
    name: 'Great Danger Signal No. 8',
    day_shape: '▼ over ▲ (Two Cones base to base - Diamond)',
    night_light: '🔴 🔴 over ⚪ (Two Red over One White)',
    wind_kts: '48 - 63 kts',
    meaning: 'Very severe cyclonic storm expected to cross coast keeping port to the south. Hurricane winds and catastrophic storm tide.',
    recommendation: 'Disaster management command in effect. Full coastal defensive lockdown.',
  },
  {
    signal: 9,
    name: 'Great Danger Signal No. 9',
    day_shape: '▲ over ⚫ (Cone Up over Ball)',
    night_light: '⚪ over 🔴 🔴 (One White over Two Red)',
    wind_kts: '48 - 63 kts',
    meaning: 'Very severe cyclonic storm expected to cross coast keeping port to the north.',
    recommendation: 'Extreme danger from destructive hurricane-force onshore surges.',
  },
  {
    signal: 10,
    name: 'Great Danger Signal No. 10',
    day_shape: '▲ over ▲ (Two Cones Apex Up)',
    night_light: '🔴 🔴 🔴 (Three Red Lights Vertically)',
    wind_kts: '≥ 64 kts',
    meaning: 'Super Cyclonic Storm expected to strike directly over port. Massive destruction and catastrophic sea inundation.',
    recommendation: 'Total catastrophe avoidance. Immediate emergency shelter protocol.',
  },
  {
    signal: 11,
    name: 'Failure of Communication Signal No. 11',
    day_shape: '⚫ over ⚫ (Two Black Balls Vertically)',
    night_light: '🔴 ⚪ 🔴 (Red over White over Red)',
    wind_kts: 'Unknown / Severe',
    meaning: 'All communications with meteorological headquarters have failed. Local port officer considers danger of bad weather imminent.',
    recommendation: 'Immediate precautionary harbor shutdown pending relay restoration.',
  },
];

export default function SafetyAlerts() {
  const { t } = useLanguage();
  const [activeTab, setActiveTab] = useState('advisories'); // 'advisories' | 'signals' | 'assessment' | 'colregs'
  const [alerts, setAlerts] = useState([]);
  const [alertsError, setAlertsError] = useState(null);
  const [livePortSignals, setLivePortSignals] = useState([]);
  const [selectedRegion, setSelectedRegion] = useState('all');
  const [selectedSignal, setSelectedSignal] = useState(1);
  const [isLoading, setIsLoading] = useState(true);

  // Safety Assessment State
  const [vesselType, setVesselType] = useState('artisanal_fishing_craft');
  const [assessmentPort, setAssessmentPort] = useState('kochi');
  const [assessmentData, setAssessmentData] = useState(null);
  const [isAssessing, setIsAssessing] = useState(false);

  useEffect(() => {
    setIsLoading(true);
    setAlertsError(null);
    fetch('/api/alerts/active')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        setIsLoading(false);
        setAlerts(Array.isArray(data?.alerts) ? data.alerts : []);
      })
      .catch(() => {
        setIsLoading(false);
        setAlerts([]);
        setAlertsError('Live advisory feed unavailable. Verify network connection or monitor VHF Ch 16 / ICG 1554.');
      });

    fetch('/api/alerts/signals')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.active_ports_status) {
          setLivePortSignals(data.active_ports_status);
        }
      })
      .catch(() => {});
  }, []);

  // Fetch real-time Safety Score assessment
  const handleRunAssessment = () => {
    setIsAssessing(true);
    fetch(`/api/safety/assess?port_name=${assessmentPort}&vessel_type=${vesselType}`)
      .then((res) => res.json())
      .then((data) => {
        setIsAssessing(false);
        setAssessmentData(data);
      })
      .catch(() => {
        setIsAssessing(false);
      });
  };

  useEffect(() => {
    handleRunAssessment();
  }, [assessmentPort, vesselType]);

  const [selectedStateSignal, setSelectedStateSignal] = useState('all');
  const [activeAlertsOnly, setActiveAlertsOnly] = useState(false);
  const [activeSignalsOnly, setActiveSignalsOnly] = useState(false);

  const signalStates = Array.from(
    new Set(livePortSignals.map((p) => p.state).filter(Boolean))
  );
  const filteredPortSignals = livePortSignals.filter((ps) => {
    const stateOk = selectedStateSignal === 'all' ? true : ps.state === selectedStateSignal;
    const signalOk = activeSignalsOnly ? Number(ps.hoisted_signal) >= 2 : true;
    return stateOk && signalOk;
  });

  const filteredAlerts = alerts.filter((al) => {
    if (activeAlertsOnly) {
      const sev = String(al.severity || '').toUpperCase();
      const isRoutine = String(al.id || '').startsWith('ADV-GEN-') && Number(al.port_warning_signal || 1) < 2 && sev === 'ADVISORY';
      if (isRoutine) return false;
    }
    if (selectedRegion === 'all') return true;
    const q = selectedRegion.toLowerCase();
    const regionMatch = al.region?.toLowerCase().includes(q);
    const zoneMatch = Array.isArray(al.affected_zones) && al.affected_zones.some((z) => String(z).toLowerCase().includes(q));
    return Boolean(regionMatch || zoneMatch);
  });

  return (
    <div className="safety-alerts-panel" style={{ maxWidth: '1100px', margin: '0 auto', padding: '20px' }}>
      {/* Panel Header */}
      <div className="panel-header" style={{ display: 'flex', alignItems: 'center', gap: '14px', marginBottom: '18px', borderBottom: '1px solid #e2e8f0', paddingBottom: '16px' }}>
        <div style={{ width: '40px', height: '40px', borderRadius: '10px', background: '#eff6ff', border: '1px solid #bfdbfe', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Shield size={20} style={{ color: '#0284c7' }} />
        </div>
        <div>
          <h3 className="panel-title" style={{ fontSize: '18px', fontWeight: '700', color: '#0f172a', margin: 0 }}>
            {t('navSafety', 'Maritime Safety & Alerts')}
          </h3>
          <span className="panel-sub" style={{ fontSize: '12.5px', color: '#64748b' }}>
            IMD Cyclone Tracking · INCOIS Kallakkadal High Waves · IMD Port Signals 1–11 · COLREGS 1972
          </span>
        </div>
      </div>

      {/* Navigation Sub-Tabs */}
      <div style={{ display: 'flex', gap: '8px', borderBottom: '1px solid #e2e8f0', paddingBottom: '12px', marginBottom: '20px', flexWrap: 'wrap' }}>
        {[
          { id: 'advisories', icon: <ShieldAlert size={15} />, label: `${t('activeAdvisories', 'Active Hazard Bulletins')} (${alerts.length})` },
          { id: 'signals', icon: <Radio size={15} />, label: t('portSignals', 'IMD Port Warning Signals (1–11)') },
          { id: 'assessment', icon: <Compass size={15} />, label: t('seaState', 'Vessel Safety Score & Douglas Sea State') },
          { id: 'colregs', icon: <ShieldCheck size={15} />, label: 'COLREGS Rule 10 Compliance' },
        ].map((tb) => {
          const isAct = activeTab === tb.id;
          return (
            <button
              key={tb.id}
              type="button"
              onClick={() => setActiveTab(tb.id)}
              style={{
                padding: '8px 14px',
                fontSize: '12.5px',
                fontWeight: '600',
                borderRadius: '8px',
                border: isAct ? '1px solid #0284c7' : '1px solid #cbd5e1',
                background: isAct ? '#eff6ff' : '#ffffff',
                color: isAct ? '#0369a1' : '#334155',
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '7px',
              }}
            >
              {tb.icon}
              <span>{tb.label}</span>
            </button>
          );
        })}
      </div>

      {/* 1. ACTIVE MARITIME HAZARD BULLETINS TAB */}
      {activeTab === 'advisories' && (
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '16px', padding: '10px 14px', background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '10px', flexWrap: 'wrap', boxShadow: '0 1px 2px rgba(15,23,42,0.03)' }}>
            <Anchor size={16} style={{ color: '#0284c7' }} />
            <span style={{ fontSize: '11.5px', fontWeight: '700', color: '#64748b', textTransform: 'uppercase' }}>Filter Coastal Basin:</span>
            <select
              value={selectedRegion}
              onChange={(e) => setSelectedRegion(e.target.value)}
              style={{ padding: '6px 12px', fontSize: '13px', background: '#f8fafc', color: '#0f172a', border: '1px solid #cbd5e1', borderRadius: '8px' }}
            >
              <option value="all">Pan-India Waters (All Basins)</option>
              <option value="gujarat">Gujarat &amp; Northern Arabian Sea</option>
              <option value="maharashtra">Maharashtra &amp; Konkan Coast</option>
              <option value="karnataka">Goa &amp; Karnataka Coast</option>
              <option value="kerala">Kerala Coast</option>
              <option value="lakshadweep">Lakshadweep Archipelago</option>
              <option value="tamil nadu">Tamil Nadu &amp; Gulf of Mannar</option>
              <option value="andhra">Andhra Pradesh Coast</option>
              <option value="odisha">Odisha &amp; West Bengal (North Bay)</option>
              <option value="andaman">Andaman &amp; Nicobar Islands</option>
            </select>
            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                fontSize: '12px',
                fontWeight: '600',
                color: activeAlertsOnly ? '#b45309' : '#475569',
                background: activeAlertsOnly ? '#fffbeb' : '#f8fafc',
                border: activeAlertsOnly ? '1px solid #fde68a' : '1px solid #cbd5e1',
                padding: '5px 10px',
                borderRadius: '8px',
                cursor: 'pointer',
              }}
            >
              <input
                type="checkbox"
                checked={activeAlertsOnly}
                onChange={(e) => setActiveAlertsOnly(e.target.checked)}
                style={{ cursor: 'pointer' }}
              />
              <span>Active Alerts Only</span>
            </label>
            <span style={{ fontSize: '12px', color: '#0284c7', fontWeight: '600', marginLeft: 'auto' }}>
              Showing {filteredAlerts.length} {activeAlertsOnly ? 'Elevated Alerts' : 'Bulletins'}
            </span>
          </div>

          {!isLoading && activeAlertsOnly && filteredAlerts.length === 0 && (
            <div style={{ marginBottom: '16px', padding: '18px', background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: '10px', color: '#065f46', fontSize: '13px', textAlign: 'center' }}>
              All monitored basins currently report normal operational sea conditions. Uncheck <strong>Active Alerts Only</strong> to inspect baseline bulletins.
            </div>
          )}

          {alertsError && (
            <div style={{ marginBottom: '16px', padding: '12px 16px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '8px', color: '#b91c1c', fontSize: '13px' }}>
              {alertsError}
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: '14px' }}>
            {filteredAlerts.map((al) => {
              const isDanger = al.severity === 'DANGER' || al.severity === 'CRITICAL';
              const isWarning = al.severity === 'WARNING';
              return (
                <div
                  key={al.id}
                  style={{
                    background: '#ffffff',
                    border: `1px solid ${isDanger ? '#fecaca' : isWarning ? '#fde68a' : '#e2e8f0'}`,
                    borderRadius: '12px',
                    padding: '16px',
                    boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                    <span
                      style={{
                        fontSize: '11px',
                        fontWeight: '700',
                        padding: '3px 9px',
                        borderRadius: '999px',
                        background: isDanger ? '#fef2f2' : isWarning ? '#fffbeb' : '#eff6ff',
                        color: isDanger ? '#b91c1c' : isWarning ? '#b45309' : '#0369a1',
                        border: `1px solid ${isDanger ? '#fecaca' : isWarning ? '#fde68a' : '#bfdbfe'}`,
                      }}
                    >
                      {al.severity}
                    </span>
                    <span style={{ fontSize: '11px', color: '#64748b', fontFamily: 'var(--font-mono)' }}>{al.id}</span>
                  </div>

                  <h4 style={{ margin: '0 0 6px 0', fontSize: '14.5px', fontWeight: '700', color: '#0f172a' }}>
                    {al.title}
                  </h4>

                  <div style={{ fontSize: '11.5px', color: '#64748b', marginBottom: '8px' }}>
                    Authority: <strong style={{ color: '#334155' }}>{al.issuing_authority || 'INCOIS / IMD'}</strong>
                  </div>

                  <p style={{ fontSize: '12.5px', color: '#475569', lineHeight: '1.5', margin: '0 0 12px 0' }}>
                    {al.description}
                  </p>

                  <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: '10px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: '11.5px', color: '#64748b' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <MapPin size={13} style={{ color: '#0284c7' }} />
                      <span>{al.region}</span>
                    </div>
                    {al.valid_until && (
                      <span style={{ color: '#b45309', fontWeight: '600' }}>{al.valid_until}</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 2. OFFICIAL IMD PORT WARNING SIGNALS (1 - 11) MATRIX */}
      {activeTab === 'signals' && (
        <div>
          <div style={{ background: '#f0f9ff', border: '1px solid #bae6fd', borderRadius: '10px', padding: '12px 16px', marginBottom: '18px', fontSize: '12.5px', color: '#0c4a6e', lineHeight: '1.5' }}>
            <strong>IMD Standard Maritime Port Warning Signal Code:</strong> Hoisted physically by port authorities at harbor signal stations (daytime flag shapes and nighttime lanterns) to warn coastal skiffs, deep-sea trawlers, and commercial ships of impending depressions, cyclones, and gale surges.
          </div>

          {livePortSignals.length > 0 && (
            <div style={{ marginBottom: '18px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', marginBottom: '10px' }}>
                <span style={{ fontSize: '12px', fontWeight: '700', color: '#334155' }}>
                  Live Telemetry-Derived Port &amp; Harbour Signals ({filteredPortSignals.length} of {livePortSignals.length} coastal hubs)
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <label
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      fontSize: '11.5px',
                      fontWeight: '600',
                      color: activeSignalsOnly ? '#b45309' : '#475569',
                      background: activeSignalsOnly ? '#fffbeb' : '#f8fafc',
                      border: activeSignalsOnly ? '1px solid #fde68a' : '1px solid #cbd5e1',
                      padding: '4px 9px',
                      borderRadius: '8px',
                      cursor: 'pointer',
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={activeSignalsOnly}
                      onChange={(e) => setActiveSignalsOnly(e.target.checked)}
                      style={{ cursor: 'pointer' }}
                    />
                    <span>Active Alerts Only (Signal #2+)</span>
                  </label>
                  <select
                    value={selectedStateSignal}
                    onChange={(e) => setSelectedStateSignal(e.target.value)}
                    style={{ padding: '5px 10px', fontSize: '12px', background: '#f8fafc', color: '#0f172a', border: '1px solid #cbd5e1', borderRadius: '8px' }}
                  >
                    <option value="all">All Coastal States &amp; UTs ({livePortSignals.length})</option>
                    {signalStates.map((st) => (
                      <option key={st} value={st}>{st}</option>
                    ))}
                  </select>
                </div>
              </div>
              {activeSignalsOnly && filteredPortSignals.length === 0 ? (
                <div style={{ padding: '16px', background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: '10px', color: '#065f46', fontSize: '12.5px', textAlign: 'center' }}>
                  All monitored Indian ports &amp; harbours are currently at Signal #1 (Normal Watch). Uncheck <strong>Active Alerts Only</strong> to view all {livePortSignals.length} coastal hubs.
                </div>
              ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(225px, 1fr))', gap: '10px', maxHeight: '300px', overflowY: 'auto', paddingRight: '4px' }}>
                {filteredPortSignals.map((ps) => (
                  <div
                    key={ps.id || ps.port}
                    onClick={() => setSelectedSignal(ps.hoisted_signal)}
                    style={{
                      background: '#ffffff',
                      border: ps.hoisted_signal >= 3 ? '1px solid #fecaca' : '1px solid #e2e8f0',
                      borderRadius: '10px',
                      padding: '10px 12px',
                      cursor: 'pointer',
                      boxShadow: '0 1px 2px rgba(15,23,42,0.03)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px', marginBottom: '3px' }}>
                      <strong style={{ fontSize: '12px', color: '#0f172a' }}>{ps.port}</strong>
                      <span style={{ fontSize: '10px', fontWeight: '700', padding: '2px 7px', borderRadius: '999px', flexShrink: 0, background: ps.hoisted_signal >= 2 ? '#fffbeb' : '#ecfdf5', color: ps.hoisted_signal >= 2 ? '#b45309' : '#047857' }}>
                        Signal #{ps.hoisted_signal}
                      </span>
                    </div>
                    {ps.state && (
                      <div style={{ fontSize: '10.5px', color: '#0284c7', fontWeight: '600', marginBottom: '2px' }}>{ps.state}</div>
                    )}
                    <div style={{ fontSize: '11px', color: '#64748b' }}>{ps.status}</div>
                  </div>
                ))}
              </div>
              )}
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: '280px 1fr', gap: '18px' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '560px', overflowY: 'auto' }}>
              {IMD_PORT_SIGNALS.map((sig) => {
                const isSelected = selectedSignal === sig.signal;
                return (
                  <button
                    key={sig.signal}
                    type="button"
                    onClick={() => setSelectedSignal(sig.signal)}
                    style={{
                      textAlign: 'left',
                      padding: '10px 12px',
                      borderRadius: '8px',
                      border: isSelected ? '1px solid #0284c7' : '1px solid #e2e8f0',
                      background: isSelected ? '#eff6ff' : '#ffffff',
                      color: '#0f172a',
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span style={{ fontSize: '12.5px', fontWeight: '700', color: isSelected ? '#0369a1' : '#0f172a' }}>
                        Signal No. {sig.signal}
                      </span>
                      <span style={{ fontSize: '10.5px', padding: '2px 6px', borderRadius: '4px', background: '#f1f5f9', color: '#475569', fontFamily: 'var(--font-mono)' }}>
                        {sig.wind_kts}
                      </span>
                    </div>
                    <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>
                      {sig.name}
                    </div>
                  </button>
                );
              })}
            </div>

            {(() => {
              const sig = IMD_PORT_SIGNALS.find((s) => s.signal === selectedSignal) || IMD_PORT_SIGNALS[0];
              const isMajor = sig.signal >= 5;
              return (
                <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '20px', boxShadow: '0 1px 3px rgba(15,23,42,0.04)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid #f1f5f9', paddingBottom: '12px', marginBottom: '16px' }}>
                    <div>
                      <span style={{ fontSize: '11px', fontWeight: '700', color: isMajor ? '#dc2626' : '#0284c7', textTransform: 'uppercase' }}>
                        {isMajor ? 'Great Danger Warning' : 'Cautionary / Warning Category'}
                      </span>
                      <h3 style={{ margin: '4px 0 0 0', fontSize: '18px', fontWeight: '700', color: '#0f172a' }}>
                        {sig.name}
                      </h3>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <span style={{ fontSize: '11px', color: '#64748b' }}>Sustained Wind Threshold:</span>
                      <div style={{ fontSize: '15px', fontWeight: '700', color: '#b45309', fontFamily: 'var(--font-mono)' }}>{sig.wind_kts}</div>
                    </div>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '18px' }}>
                    <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '12px' }}>
                      <span style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', fontWeight: '700' }}>Day Shape (Flag Mast):</span>
                      <div style={{ fontSize: '14px', fontWeight: '700', color: '#0f172a', marginTop: '6px' }}>
                        {sig.day_shape}
                      </div>
                    </div>
                    <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '12px' }}>
                      <span style={{ fontSize: '11px', color: '#64748b', textTransform: 'uppercase', fontWeight: '700' }}>Night Signal (Masthead Lamps):</span>
                      <div style={{ fontSize: '14px', fontWeight: '700', color: '#0f172a', marginTop: '6px' }}>
                        {sig.night_light}
                      </div>
                    </div>
                  </div>

                  <div style={{ marginBottom: '16px' }}>
                    <h5 style={{ margin: '0 0 6px 0', fontSize: '11.5px', color: '#64748b', textTransform: 'uppercase' }}>Official Meteorological Meaning:</h5>
                    <p style={{ margin: 0, fontSize: '13px', color: '#334155', lineHeight: '1.6' }}>
                      {sig.meaning}
                    </p>
                  </div>

                  <div style={{ background: '#ecfdf5', border: '1px solid #a7f3d0', borderRadius: '8px', padding: '12px 14px' }}>
                    <h5 style={{ margin: '0 0 4px 0', fontSize: '11.5px', color: '#047857', textTransform: 'uppercase', fontWeight: '700' }}>Operational Directive for Fishermen:</h5>
                    <div style={{ fontSize: '12.5px', color: '#064e3b', lineHeight: '1.5' }}>
                      {sig.recommendation}
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* 3. VESSEL SAFETY SCORE & DOUGLAS SEA STATE CALCULATOR */}
      {activeTab === 'assessment' && (
        <div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '14px', marginBottom: '18px' }}>
            <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px' }}>
              <label style={{ fontSize: '11px', fontWeight: '700', color: '#64748b', textTransform: 'uppercase', display: 'block', marginBottom: '6px' }}>
                Departure Port / Location:
              </label>
              <select
                value={assessmentPort}
                onChange={(e) => setAssessmentPort(e.target.value)}
                style={{ width: '100%', padding: '8px 10px', background: '#f8fafc', color: '#0f172a', border: '1px solid #cbd5e1', borderRadius: '8px', fontSize: '13px' }}
              >
                {groupByState(WEATHER_AND_SAFETY_HUBS).map(([stateName, items]) => (
                  <optgroup key={stateName} label={stateName}>
                    {items.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>

            <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '14px' }}>
              <label style={{ fontSize: '11px', fontWeight: '700', color: '#64748b', textTransform: 'uppercase', display: 'block', marginBottom: '6px' }}>
                Vessel Craft Classification:
              </label>
              <select
                value={vesselType}
                onChange={(e) => setVesselType(e.target.value)}
                style={{ width: '100%', padding: '8px 10px', background: '#f8fafc', color: '#0f172a', border: '1px solid #cbd5e1', borderRadius: '8px', fontSize: '13px' }}
              >
                <option value="artisanal_fishing_craft">Artisanal Motorized Skiff (OBM, &lt;15m)</option>
                <option value="mechanized_boat">Mechanized Fishing Trawler (15–30m)</option>
                <option value="deep_sea_trawler">Deep-Sea Tuna Longliner (&gt;30m)</option>
                <option value="coastal_patrol">Coast Guard / Coastal Police Patrol</option>
              </select>
            </div>
          </div>

          {isAssessing && (
            <div style={{ textAlign: 'center', padding: '40px', color: '#64748b' }}>
              Computing deterministic marine risk score &amp; sea state...
            </div>
          )}

          {!isAssessing && assessmentData && (
            <div style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '20px', boxShadow: '0 1px 3px rgba(15,23,42,0.04)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '16px', borderBottom: '1px solid #f1f5f9', paddingBottom: '16px', marginBottom: '18px' }}>
                <div>
                  <span style={{ fontSize: '11px', color: '#64748b', fontWeight: '600', textTransform: 'uppercase' }}>Evaluated Marine Sector:</span>
                  <h3 style={{ margin: '2px 0 0 0', fontSize: '18px', fontWeight: '700', color: '#0f172a' }}>
                    {assessmentData.location?.name}
                  </h3>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '18px' }}>
                  {/* SVG Safety Radial Arc Gauge */}
                  {(() => {
                    const sc = Math.max(0, Math.min(100, Number(assessmentData.safety_score) || 0));
                    const col = sc >= 70 ? '#059669' : sc >= 50 ? '#d97706' : '#dc2626';
                    const arcLen = Math.PI * 36;
                    const dash = (sc / 100) * arcLen;
                    return (
                      <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <svg viewBox="0 0 92 54" style={{ width: '92px', height: '54px' }}>
                          <path d="M 10 46 A 36 36 0 0 1 82 46" fill="none" stroke="#e2e8f0" strokeWidth="7" strokeLinecap="round" />
                          <path d="M 10 46 A 36 36 0 0 1 82 46" fill="none" stroke={col} strokeWidth="7" strokeLinecap="round" strokeDasharray={`${dash} ${arcLen}`} />
                          <text x="46" y="42" textAnchor="middle" fill="#0f172a" fontSize="14" fontWeight="800">{sc}</text>
                        </svg>
                        <div>
                          <span style={{ fontSize: '11px', color: '#64748b', display: 'block' }}>Safety Index</span>
                          <strong style={{ fontSize: '14px', color: col }}>{sc} / 100 ({assessmentData.overall_risk})</strong>
                        </div>
                      </div>
                    );
                  })()}

                  <div
                    style={{
                      padding: '8px 14px',
                      borderRadius: '999px',
                      background: assessmentData.is_safe_to_sail ? '#ecfdf5' : '#fef2f2',
                      border: `1px solid ${assessmentData.is_safe_to_sail ? '#a7f3d0' : '#fecaca'}`,
                      color: assessmentData.is_safe_to_sail ? '#047857' : '#b91c1c',
                      fontWeight: '700',
                      fontSize: '12.5px',
                    }}
                  >
                    {assessmentData.is_safe_to_sail ? 'SAFE TO SAIL' : 'HARBOUR SHELTER ADVISED'}
                  </div>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '12px', marginBottom: '18px' }}>
                <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', padding: '12px 14px', borderRadius: '10px' }}>
                  <span style={{ fontSize: '11px', color: '#64748b', fontWeight: '600' }}>Wave Height</span>
                  <div style={{ fontSize: '18px', fontWeight: '700', color: '#0f172a', fontFamily: 'var(--font-mono)', marginTop: '2px' }}>{assessmentData.metrics?.wave_height_meters} m</div>
                </div>
                <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', padding: '12px 14px', borderRadius: '10px' }}>
                  <span style={{ fontSize: '11px', color: '#64748b', fontWeight: '600' }}>Wind Speed</span>
                  <div style={{ fontSize: '18px', fontWeight: '700', color: '#0f172a', fontFamily: 'var(--font-mono)', marginTop: '2px' }}>{assessmentData.metrics?.wind_speed_knots} kts</div>
                </div>
                <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', padding: '12px 14px', borderRadius: '10px' }}>
                  <span style={{ fontSize: '11px', color: '#64748b', fontWeight: '600' }}>Douglas Sea State</span>
                  <div style={{ fontSize: '16px', fontWeight: '700', color: '#0284c7', marginTop: '2px' }}>Code {assessmentData.metrics?.douglas_sea_state} ({assessmentData.metrics?.douglas_sea_state_label || 'Calculated'})</div>
                </div>
                <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', padding: '12px 14px', borderRadius: '10px' }}>
                  <span style={{ fontSize: '11px', color: '#64748b', fontWeight: '600' }}>Beaufort Force</span>
                  <div style={{ fontSize: '18px', fontWeight: '700', color: '#b45309', fontFamily: 'var(--font-mono)', marginTop: '2px' }}>Force {assessmentData.metrics?.beaufort_wind_force}</div>
                </div>
              </div>

              <div style={{ background: '#f0f9ff', border: '1px solid #bae6fd', borderRadius: '10px', padding: '12px 16px' }}>
                <span style={{ fontSize: '11px', fontWeight: '700', color: '#0369a1', textTransform: 'uppercase' }}>Operational Safety Advisory:</span>
                <div style={{ fontSize: '13px', color: '#0f172a', marginTop: '4px', lineHeight: '1.5' }}>
                  {assessmentData.advisory_headline}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4. COLREGS RULE 10 COMPLIANCE TAB */}
      {activeTab === 'colregs' && (
        <div>
          <div className="compliance-card" style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '12px', padding: '20px', marginBottom: '18px', boxShadow: '0 1px 3px rgba(15,23,42,0.04)' }}>
            <div className="compliance-header" style={{ display: 'flex', alignItems: 'center', gap: '10px', borderBottom: '1px solid #f1f5f9', paddingBottom: '12px', marginBottom: '16px' }}>
              <ShieldCheck size={22} style={{ color: '#059669' }} />
              <div>
                <h4 style={{ margin: 0, fontSize: '16px', color: '#0f172a' }}>COLREGS Rule 10 TSS Compliance Checklist</h4>
                <span style={{ fontSize: '11.5px', color: '#64748b' }}>International Regulations for Preventing Collisions at Sea (1972)</span>
              </div>
            </div>

            <div className="rules-checklist" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', background: '#f8fafc', border: '1px solid #e2e8f0', padding: '12px', borderRadius: '8px' }}>
                <CheckCircle2 size={18} style={{ color: '#059669', marginTop: '2px', flexShrink: 0 }} />
                <div style={{ fontSize: '12.5px', color: '#334155' }}>
                  <strong style={{ color: '#0f172a' }}>Rule 10(b) - Direction of Traffic Flow:</strong> Vessels using Traffic Separation Schemes must proceed in the designated direction of traffic lane.
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', background: '#f8fafc', border: '1px solid #e2e8f0', padding: '12px', borderRadius: '8px' }}>
                <CheckCircle2 size={18} style={{ color: '#059669', marginTop: '2px', flexShrink: 0 }} />
                <div style={{ fontSize: '12.5px', color: '#334155' }}>
                  <strong style={{ color: '#0f172a' }}>Rule 10(c) - Separation Zone Buffer:</strong> Maintain minimum clearance margin &gt; 1.5 NM from separation line. Only cross at right angles when necessary.
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', background: '#f8fafc', border: '1px solid #e2e8f0', padding: '12px', borderRadius: '8px' }}>
                <CheckCircle2 size={18} style={{ color: '#059669', marginTop: '2px', flexShrink: 0 }} />
                <div style={{ fontSize: '12.5px', color: '#334155' }}>
                  <strong style={{ color: '#0f172a' }}>Rule 10(d) - Inshore Traffic Zones (ITZ):</strong> Artisanal motorized canoes and vessels under 20m are permitted inshore navigation without impeding commercial trunk corridor.
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Emergency Helpline Bar */}
      <div style={{ marginTop: '24px', padding: '14px 18px', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '10px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
        <div style={{ fontSize: '12.5px', color: '#7f1d1d' }}>
          <strong>Indian Coast Guard Emergency Search &amp; Rescue (MRCC):</strong> Toll-Free <strong style={{ color: '#dc2626' }}>1554</strong> · VHF Channel 16
        </div>
        <div style={{ fontSize: '11.5px', color: '#991b1b' }}>
          INCOIS Ocean State Forecast Helpdesk: +91 40 23895000
        </div>
      </div>
    </div>
  );
}
