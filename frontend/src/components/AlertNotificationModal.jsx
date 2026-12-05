import React, { useState, useEffect, useCallback } from 'react';
import { useLanguage } from '../context/LanguageContext';
import {
  Bell,
  AlertTriangle,
  Wind,
  Waves,
  Gauge,
  Flag,
  MapPin,
  X,
  ExternalLink,
  RefreshCw,
  CheckCircle2,
  Navigation,
  Clock,
} from 'lucide-react';

function isRoutineBulletin(al) {
  return Boolean(al?.is_routine_bulletin || String(al?.id || '').startsWith('ADV-GEN-'));
}

function formatValidUntil(isoStr) {
  if (!isoStr) return null;
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return isoStr;
  return dt.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export default function AlertNotificationModal({
  isOpen,
  onClose,
  onViewOnMap,
  onNavigateSafety,
}) {
  const { t } = useLanguage();
  const [alerts, setAlerts] = useState([]);
  const [activeFilter, setActiveFilter] = useState('all'); // 'all' | 'warnings' | 'cyclone' | 'high_wave' | 'squall'
  const [dismissedIds, setDismissedIds] = useState(new Set());
  const [isLoading, setIsLoading] = useState(true);
  const [fetchError, setFetchError] = useState(null);
  const [lastFetchedAt, setLastFetchedAt] = useState(null);

  const loadAlerts = useCallback(() => {
    setIsLoading(true);
    setFetchError(null);
    fetch('/api/alerts/active')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        setIsLoading(false);
        const list = Array.isArray(data?.alerts) ? data.alerts : [];
        // Sort active warnings above routine calm coastal status cards
        list.sort((a, b) => Number(isRoutineBulletin(a)) - Number(isRoutineBulletin(b)));
        setAlerts(list);
        setLastFetchedAt(
          new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })
        );
      })
      .catch(() => {
        setIsLoading(false);
        setAlerts([]);
        setFetchError('Unable to reach ORCA live maritime alert server. Monitor VHF Channel 16.');
      });
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    loadAlerts();
  }, [isOpen, loadAlerts]);

  useEffect(() => {
    if (!isOpen) return;
    const onEsc = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onEsc);
    return () => document.removeEventListener('keydown', onEsc);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const handleDismiss = (id, e) => {
    e.stopPropagation();
    setDismissedIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
  };

  const visibleAlerts = alerts.filter((a) => !dismissedIds.has(a.id));

  const matchesCategory = (a, filter) => {
    const routine = isRoutineBulletin(a);
    const type = String(a.advisory_type || '').toUpperCase();
    const title = String(a.title || '').toLowerCase();

    if (filter === 'all') return true;
    if (filter === 'warnings') return !routine;
    if (filter === 'cyclone') return !routine && (type === 'CYCLONE' || title.includes('cyclone') || title.includes('depression'));
    if (filter === 'high_wave') return !routine && (type === 'HIGH_WAVE' || type === 'ROUGH_SEA' || title.includes('wave') || title.includes('swell'));
    if (filter === 'squall') return !routine && (type === 'SQUALL' || type === 'LIGHTNING' || title.includes('lightning') || title.includes('squall'));
    return true;
  };

  const counts = {
    all: visibleAlerts.length,
    warnings: visibleAlerts.filter((a) => matchesCategory(a, 'warnings')).length,
    cyclone: visibleAlerts.filter((a) => matchesCategory(a, 'cyclone')).length,
    high_wave: visibleAlerts.filter((a) => matchesCategory(a, 'high_wave')).length,
    squall: visibleAlerts.filter((a) => matchesCategory(a, 'squall')).length,
  };

  const filteredAlerts = visibleAlerts.filter((a) => matchesCategory(a, activeFilter));

  const getSeverityStyle = (al) => {
    if (isRoutineBulletin(al)) {
      return {
        label: 'NORMAL WATCH',
        badge: { background: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0' },
        cardBorder: '1px solid #e2e8f0',
      };
    }
    const s = String(al.severity || '').toUpperCase();
    if (s === 'CRITICAL' || s === 'DANGER') {
      return {
        label: s,
        badge: { background: '#fef2f2', color: '#dc2626', border: '1px solid #fecaca' },
        cardBorder: '1px solid #fca5a5',
      };
    }
    if (s === 'WARNING' || s === 'WATCH') {
      return {
        label: s,
        badge: { background: '#fffbeb', color: '#b45309', border: '1px solid #fde68a' },
        cardBorder: '1px solid #fcd34d',
      };
    }
    return {
      label: s || 'ADVISORY',
      badge: { background: '#f0f9ff', color: '#0369a1', border: '1px solid #bae6fd' },
      cardBorder: '1px solid #cbd5e1',
    };
  };

  return (
    <div
      className="alert-modal-backdrop"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.55)',
        backdropFilter: 'blur(4px)',
        zIndex: 9999,
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'center',
        padding: '64px 16px 20px 16px',
      }}
    >
      <div
        className="alert-modal-dialog"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '660px',
          maxHeight: '85vh',
          display: 'flex',
          flexDirection: 'column',
          backgroundColor: '#ffffff',
          border: '1px solid #cbd5e1',
          borderRadius: '14px',
          boxShadow: '0 24px 48px rgba(15, 23, 42, 0.22)',
          overflow: 'hidden',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '15px 20px',
            background: '#ffffff',
            borderBottom: '1px solid #e2e8f0',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '11px' }}>
            <div
              style={{
                width: '36px',
                height: '36px',
                borderRadius: '10px',
                background: counts.warnings > 0 ? '#fef2f2' : '#f0f9ff',
                border: `1px solid ${counts.warnings > 0 ? '#fecaca' : '#bae6fd'}`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0,
              }}
            >
              <Bell size={18} style={{ color: counts.warnings > 0 ? '#dc2626' : '#0284c7' }} />
            </div>
            <div>
              <h3 style={{ margin: 0, fontSize: '15px', fontWeight: '700', color: '#0f172a' }}>
                {t('activeAdvisories', 'Coastal Weather Advisories & Port Signals')}
              </h3>
              <div style={{ fontSize: '11.5px', color: '#64748b', marginTop: '2px' }}>
                Live Open-Meteo + GDACS feed evaluated against IMD &amp; INCOIS thresholds
                {lastFetchedAt ? ` · Updated ${lastFetchedAt}` : ''}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <button
              type="button"
              onClick={loadAlerts}
              disabled={isLoading}
              title="Refresh live alerts"
              style={{
                background: '#f8fafc',
                border: '1px solid #e2e8f0',
                color: '#334155',
                cursor: isLoading ? 'wait' : 'pointer',
                padding: '7px',
                borderRadius: '8px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <RefreshCw size={15} />
            </button>
            <button
              type="button"
              onClick={onClose}
              title="Close"
              style={{
                background: '#f8fafc',
                border: '1px solid #e2e8f0',
                color: '#475569',
                cursor: 'pointer',
                padding: '7px',
                borderRadius: '8px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Live Status Banner */}
        {!isLoading && !fetchError && (
          <div
            style={{
              padding: '9px 20px',
              background: counts.warnings > 0 ? '#fffbeb' : '#f0fdf4',
              borderBottom: '1px solid #e2e8f0',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexWrap: 'wrap',
              gap: '8px',
              fontSize: '12px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '7px', fontWeight: '600', color: counts.warnings > 0 ? '#92400e' : '#166534' }}>
              {counts.warnings > 0 ? (
                <>
                  <AlertTriangle size={14} />
                  <span>{counts.warnings} active hazard warning{counts.warnings > 1 ? 's' : ''} detected along Indian coastal belts</span>
                </>
              ) : (
                <>
                  <CheckCircle2 size={14} />
                  <span>All {counts.all} monitored coastal sectors are currently calm (0 active severe warnings)</span>
                </>
              )}
            </div>
          </div>
        )}

        {/* Filter Bar */}
        <div
          style={{
            padding: '10px 20px',
            background: '#f8fafc',
            borderBottom: '1px solid #e2e8f0',
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            overflowX: 'auto',
          }}
        >
          {[
            { id: 'all', label: 'All Sectors', count: counts.all },
            { id: 'warnings', label: 'Warnings', count: counts.warnings },
            { id: 'cyclone', label: 'Cyclone', count: counts.cyclone },
            { id: 'high_wave', label: 'High Waves', count: counts.high_wave },
            { id: 'squall', label: 'Lightning / Squall', count: counts.squall },
          ].map((tab) => {
            const active = activeFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveFilter(tab.id)}
                style={{
                  padding: '5px 11px',
                  fontSize: '11.5px',
                  fontWeight: '600',
                  borderRadius: '999px',
                  border: `1px solid ${active ? '#0284c7' : '#cbd5e1'}`,
                  background: active ? '#0284c7' : '#ffffff',
                  color: active ? '#ffffff' : '#334155',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                }}
              >
                {tab.label} ({tab.count})
              </button>
            );
          })}
        </div>

        {/* Scrollable Alerts List */}
        <div
          style={{
            flex: 1,
            overflowY: 'auto',
            padding: '16px 20px',
            background: '#f8fafc',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
          }}
        >
          {isLoading && (
            <div style={{ textAlign: 'center', padding: '36px', color: '#64748b', fontSize: '13px' }}>
              Fetching live regional wind, wave, pressure, and cyclone bulletins...
            </div>
          )}

          {!isLoading && fetchError && (
            <div style={{ textAlign: 'center', padding: '28px 20px', color: '#991b1b', background: '#fef2f2', border: '1px solid #fecaca', borderRadius: '10px' }}>
              <AlertTriangle size={28} style={{ color: '#dc2626', margin: '0 auto 8px auto' }} />
              <div style={{ fontSize: '13.5px', fontWeight: '700' }}>Live Alert Feed Unavailable</div>
              <p style={{ fontSize: '12px', marginTop: '4px' }}>{fetchError}</p>
            </div>
          )}

          {!isLoading && !fetchError && filteredAlerts.length === 0 && (
            <div style={{ textAlign: 'center', padding: '36px 20px', color: '#64748b', background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: '10px' }}>
              <CheckCircle2 size={32} style={{ color: '#10b981', margin: '0 auto 8px auto' }} />
              <div style={{ fontSize: '14px', fontWeight: '600', color: '#0f172a' }}>
                No active hazard warnings in this category
              </div>
              <p style={{ fontSize: '12px', marginTop: '4px' }}>
                Switch to &ldquo;All Sectors&rdquo; to view live regional wind, wave, and sea-level watch status across all 10 coastal belts.
              </p>
            </div>
          )}

          {!isLoading &&
            filteredAlerts.map((al) => {
              const style = getSeverityStyle(al);
              const validStr = formatValidUntil(al.valid_to || al.valid_until);
              const portSignalNum = Number(al.port_warning_signal ?? 0);
              const zones = Array.isArray(al.affected_zones) ? al.affected_zones : [];
              return (
                <div
                  key={al.id}
                  style={{
                    backgroundColor: '#ffffff',
                    border: style.cardBorder,
                    borderRadius: '10px',
                    padding: '13px 15px',
                    boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04)',
                  }}
                >
                  {/* Top Meta Row */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                      marginBottom: '6px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <span
                        style={{
                          fontSize: '10px',
                          fontWeight: '700',
                          padding: '2px 7px',
                          borderRadius: '5px',
                          letterSpacing: '0.03em',
                          ...style.badge,
                        }}
                      >
                        {style.label}
                      </span>
                      <span style={{ fontSize: '11px', color: '#64748b', fontWeight: '500' }}>
                        {al.issuing_authority || 'Open-Meteo · IMD/INCOIS Rules'}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => handleDismiss(al.id, e)}
                      title="Dismiss from list"
                      style={{
                        background: 'transparent',
                        border: 'none',
                        color: '#94a3b8',
                        cursor: 'pointer',
                        padding: '2px',
                        borderRadius: '4px',
                      }}
                    >
                      <X size={14} />
                    </button>
                  </div>

                  {/* Title & Summary */}
                  <h4 style={{ margin: '0 0 4px 0', fontSize: '13.5px', fontWeight: '700', color: '#0f172a' }}>
                    {al.title}
                  </h4>
                  <p style={{ margin: '0 0 10px 0', fontSize: '12px', color: '#475569', lineHeight: '1.45' }}>
                    {al.description}
                  </p>

                  {/* Live Telemetry Chips */}
                  {(al.wave_height_m != null || al.wind_speed_kts != null || al.pressure_hpa != null) && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '10px' }}>
                      {al.wave_height_m != null && (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '11px', fontWeight: '600', color: '#0369a1', background: '#f0f9ff', border: '1px solid #bae6fd', borderRadius: '6px', padding: '3px 8px' }}>
                          <Waves size={12} /> Waves: {al.wave_height_m}m
                        </span>
                      )}
                      {al.wind_speed_kts != null && (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '11px', fontWeight: '600', color: '#334155', background: '#f1f5f9', border: '1px solid #cbd5e1', borderRadius: '6px', padding: '3px 8px' }}>
                          <Wind size={12} /> Wind: {al.wind_speed_kts} kts ({al.wind_speed_kmh} km/h)
                        </span>
                      )}
                      {al.pressure_hpa != null && (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '11px', fontWeight: '600', color: '#334155', background: '#f1f5f9', border: '1px solid #cbd5e1', borderRadius: '6px', padding: '3px 8px' }}>
                          <Gauge size={12} /> {al.pressure_hpa} hPa
                        </span>
                      )}
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          fontSize: '11px',
                          fontWeight: '600',
                          color: portSignalNum >= 2 ? '#b45309' : '#475569',
                          background: portSignalNum >= 2 ? '#fffbeb' : '#f8fafc',
                          border: `1px solid ${portSignalNum >= 2 ? '#fde68a' : '#e2e8f0'}`,
                          borderRadius: '6px',
                          padding: '3px 8px',
                        }}
                      >
                        <Flag size={11} />
                        {portSignalNum > 0 ? `Port Signal ${portSignalNum}` : 'Port Signal: Normal Watch'}
                      </span>
                    </div>
                  )}

                  {/* Affected Coastal Ports */}
                  {zones.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px', marginBottom: '10px' }}>
                      {zones.slice(0, 5).map((z) => (
                        <span
                          key={z}
                          style={{
                            fontSize: '10.5px',
                            color: '#475569',
                            background: '#f8fafc',
                            border: '1px solid #e2e8f0',
                            borderRadius: '4px',
                            padding: '1px 6px',
                          }}
                        >
                          {z}
                        </span>
                      ))}
                      {zones.length > 5 && (
                        <span style={{ fontSize: '10.5px', color: '#64748b', padding: '1px 4px' }}>
                          +{zones.length - 5} more
                        </span>
                      )}
                    </div>
                  )}

                  {/* Bottom Action & Region Bar */}
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      fontSize: '11px',
                      color: '#64748b',
                      borderTop: '1px solid #f1f5f9',
                      paddingTop: '8px',
                      flexWrap: 'wrap',
                      gap: '8px',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: '#334155', fontWeight: '500' }}>
                        <MapPin size={12} style={{ color: '#0284c7' }} />
                        {al.region || 'Indian Ocean Basin'}
                      </span>
                      {validStr && (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                          <Clock size={12} /> Valid until {validStr}
                        </span>
                      )}
                    </div>

                    {al.latitude != null && al.longitude != null && onViewOnMap && (
                      <button
                        type="button"
                        onClick={() => onViewOnMap(al.latitude, al.longitude)}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          fontSize: '11px',
                          fontWeight: '600',
                          color: '#0284c7',
                          background: '#f0f9ff',
                          border: '1px solid #bae6fd',
                          borderRadius: '6px',
                          padding: '3px 9px',
                          cursor: 'pointer',
                        }}
                      >
                        <Navigation size={11} />
                        <span>View on Map</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
        </div>

        {/* Footer */}
        <div
          style={{
            padding: '12px 20px',
            background: '#ffffff',
            borderTop: '1px solid #e2e8f0',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '10px',
          }}
        >
          <div style={{ fontSize: '11.5px', color: '#475569' }}>
            Indian Coast Guard SAR: <strong style={{ color: '#dc2626' }}>1554</strong> · VHF Channel 16 (156.800 MHz)
          </div>

          <button
            type="button"
            onClick={() => {
              onClose();
              if (onNavigateSafety) onNavigateSafety();
            }}
            style={{
              padding: '7px 14px',
              fontSize: '12px',
              fontWeight: '600',
              background: '#0284c7',
              color: '#ffffff',
              border: 'none',
              borderRadius: '8px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
            }}
          >
            <span>{t('portSignals', 'Open Safety Matrix & Port Signals')}</span>
            <ExternalLink size={13} />
          </button>
        </div>
      </div>
    </div>
  );
}
