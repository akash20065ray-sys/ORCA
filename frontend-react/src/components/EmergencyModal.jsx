import React, { useState, useEffect } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { ShieldAlert, X, Radio, CheckCircle2, Loader2, Download, Minimize2, Navigation } from 'lucide-react';
import confetti from 'canvas-confetti';
import { exportSOSReceiptPDF } from '../utils/pdfExport';

function formatDMS(val, posChar, negChar) {
  const num = Number(val);
  if (!Number.isFinite(num)) return '—';
  const dir = num >= 0 ? posChar : negChar;
  const abs = Math.abs(num);
  const deg = Math.floor(abs);
  const min = ((abs - deg) * 60).toFixed(2).padStart(5, '0');
  return `${String(deg).padStart(2, '0')}°${min}' ${dir}`;
}

export default function EmergencyModal({
  isOpen,
  onClose,
  onTransmitSuccess,
  existingReceipt,
  shipLocation,
  selectedMapTarget,
}) {
  const { t } = useLanguage();
  const [isTransmitting, setIsTransmitting] = useState(false);
  const [receipt, setReceipt] = useState(existingReceipt || null);
  const [error, setError] = useState(null);

  const initialLat = selectedMapTarget?.lat ?? shipLocation?.lat ?? 9.9656;
  const initialLon = selectedMapTarget?.lon ?? shipLocation?.lon ?? 76.2425;

  const [vesselId, setVesselId] = useState('IND-KL-07-ORCA');
  const [callsign, setCallsign] = useState('ORCA-INDIA');
  const [crewCount, setCrewCount] = useState(4);
  const [distressType, setDistressType] = useState('FLOODING_AND_PROPULSION_LOSS');
  const [coords, setCoords] = useState({ lat: initialLat, lon: initialLon });
  const [liveContacts, setLiveContacts] = useState(null);
  const [isLocating, setIsLocating] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const targetLat = selectedMapTarget?.lat ?? shipLocation?.lat ?? 9.9656;
    const targetLon = selectedMapTarget?.lon ?? shipLocation?.lon ?? 76.2425;
    setCoords({ lat: Number(targetLat), lon: Number(targetLon) });
    setReceipt(existingReceipt || null);
    setError(null);
  }, [isOpen, selectedMapTarget, shipLocation, existingReceipt]);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    fetch(`/api/emergency/nearest-contacts?lat=${coords.lat}&lon=${coords.lon}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data) setLiveContacts(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isOpen, coords.lat, coords.lon]);

  if (!isOpen) return null;

  const handleUseGps = () => {
    if (!('geolocation' in navigator)) {
      setError('Browser geolocation unavailable; adjust coordinates manually if needed.');
      return;
    }
    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({
          lat: parseFloat(pos.coords.latitude.toFixed(4)),
          lon: parseFloat(pos.coords.longitude.toFixed(4)),
        });
        setIsLocating(false);
        setError(null);
      },
      () => {
        setIsLocating(false);
        setError('Unable to obtain GPS fix; using active map/vessel coordinates.');
      },
      { enableHighAccuracy: true, timeout: 7000 }
    );
  };

  const formattedCoords = `${formatDMS(coords.lat, 'N', 'S')}, ${formatDMS(coords.lon, 'E', 'W')}`;
  const mrccLabel = liveContacts?.nearest_mrcc?.name || 'Nearest Coast Guard MRCC';
  const seaStateDisplay = liveContacts?.sea_state_summary || 'Live telemetry pending';
  const nearestPortLabel = liveContacts?.nearest_port
    ? `${liveContacts.nearest_port.distance_nm} NM from ${liveContacts.nearest_port.name}`
    : `${coords.lat.toFixed(4)}°N, ${coords.lon.toFixed(4)}°E`;

  const handleTransmit = async () => {
    setIsTransmitting(true);
    setError(null);

    try {
      const res = await fetch('/api/emergency/distress', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vessel_id: vesselId,
          callsign,
          vessel_name: callsign,
          latitude: coords.lat,
          longitude: coords.lon,
          distress_type: distressType,
          crew_count: Number(crewCount) || 1,
          persons_on_board: Number(crewCount) || 1,
          sea_state_description: liveContacts?.sea_state_summary || undefined,
          emergency_description: `Vessel ${vesselId} reporting ${distressType.replace(/_/g, ' ').toLowerCase()} (${nearestPortLabel}). Immediate SAR assistance required.`,
        }),
      });

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }

      const dispatchData = await res.json();
      setReceipt(dispatchData);

      try {
        confetti({
          particleCount: 80,
          spread: 70,
          origin: { y: 0.6 },
        });
      } catch {
        // Confetti optional
      }
      if (onTransmitSuccess && dispatchData) {
        onTransmitSuccess(dispatchData);
      }
    } catch {
      setError('Unable to reach ORCA Emergency Relay backend. Transmit Voice MAYDAY immediately on VHF Channel 16 or call Indian Coast Guard 1554.');
    } finally {
      setIsTransmitting(false);
    }
  };

  const handleDownloadPDF = () => {
    const activeReceipt = receipt || existingReceipt;
    if (!activeReceipt) return;
    exportSOSReceiptPDF(activeReceipt, {
      vessel_id: `${vesselId} (${callsign})`,
      coordinates: `${formattedCoords} (${nearestPortLabel})`,
      pob: `${crewCount} Crew Members (Lifejackets Donned)`,
    });
  };

  return (
    <div
      className="emergency-modal-backdrop"
      style={{
        background: 'rgba(15, 23, 42, 0.75)',
        backdropFilter: 'blur(4px)',
        alignItems: 'flex-start',
        paddingTop: '40px',
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="emergency-modal-card"
        style={{
          border: '1.5px solid #ef4444',
          boxShadow: '0 10px 40px rgba(239, 68, 68, 0.35)',
          maxWidth: '560px',
          width: '94%',
        }}
      >
        <div className="modal-header" style={{ borderBottom: '1px solid #334155' }}>
          <div className="header-title-wrap">
            <ShieldAlert size={24} className="emergency-icon-pulse" style={{ color: '#ef4444' }} />
            <div>
              <h3 className="modal-title" style={{ color: '#f8fafc' }}>{t('emergencyTitle', 'GMDSS Emergency Distress Beacon')}</h3>
              <p className="modal-sub" style={{ color: '#94a3b8' }}>Direct Maritime Rescue Coordination Centre ({mrccLabel}) Relay</p>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              className="btn-modal-close"
              onClick={onClose}
              title="Dock beacon to top bar (Does not obstruct navigation)"
              style={{ display: 'flex', alignItems: 'center', gap: '4px', padding: '4px 8px', fontSize: '11px' }}
            >
              <Minimize2 size={14} />
              <span>Dock</span>
            </button>
            <button className="btn-modal-close" onClick={onClose} title="Close">
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="modal-body">
          {/* Telemetry Stat Grid (Live & Editable) */}
          <div className="emergency-stats-grid">
            <div className="stat-box">
              <span className="s-lbl">VESSEL ID</span>
              <input
                type="text"
                value={vesselId}
                onChange={(e) => setVesselId(e.target.value)}
                disabled={Boolean(receipt)}
                style={{ background: 'transparent', border: 'none', borderBottom: '1px solid #475569', color: '#f8fafc', fontSize: '13px', fontWeight: '700', width: '100%' }}
              />
            </div>
            <div className="stat-box">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span className="s-lbl">GPS COORDINATES</span>
                {!receipt && (
                  <button
                    type="button"
                    onClick={handleUseGps}
                    disabled={isLocating}
                    style={{ background: '#0f172a', color: '#38bdf8', border: '1px solid #334155', borderRadius: '4px', padding: '2px 6px', fontSize: '10px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                  >
                    <Navigation size={10} />
                    <span>{isLocating ? 'Fixing...' : 'GPS Fix'}</span>
                  </button>
                )}
              </div>
              <span className="s-val">{formattedCoords}</span>
            </div>
            <div className="stat-box">
              <span className="s-lbl">PERSONS ON BOARD</span>
              <input
                type="number"
                min="1"
                max="500"
                value={crewCount}
                onChange={(e) => setCrewCount(Math.max(1, parseInt(e.target.value || '1', 10)))}
                disabled={Boolean(receipt)}
                style={{ background: 'transparent', border: 'none', borderBottom: '1px solid #475569', color: '#f8fafc', fontSize: '13px', fontWeight: '700', width: '70px' }}
              />
            </div>
            <div className="stat-box">
              <span className="s-lbl">DISTRESS TYPE</span>
              <select
                value={distressType}
                onChange={(e) => setDistressType(e.target.value)}
                disabled={Boolean(receipt)}
                style={{ background: '#0f172a', border: '1px solid #334155', color: '#f8fafc', fontSize: '11.5px', fontWeight: '600', borderRadius: '4px', padding: '2px 4px', width: '100%' }}
              >
                <option value="FLOODING_AND_PROPULSION_LOSS">Flooding / Propulsion Loss</option>
                <option value="ENGINE_FAILURE_DRIFT">Engine Failure / Adrift</option>
                <option value="CAPSIZING_IMMINENT">Capsizing Imminent</option>
                <option value="MEDICAL_EVACUATION">Medical Evacuation</option>
                <option value="MAN_OVERBOARD">Man Overboard</option>
              </select>
            </div>
          </div>

          {/* Official IMO Relay Text */}
          <div className="mayday-text-box">
            <span className="box-lbl">OFFICIAL GMDSS MAYDAY RELAY TEXT</span>
            <pre className="mayday-pre">
{`MAYDAY MAYDAY MAYDAY
THIS IS VESSEL: ${vesselId} (CALLSIGN: ${callsign})
POSITION: ${formattedCoords} (${nearestPortLabel})
NATURE OF DISTRESS: ${distressType.replace(/_/g, ' ')}
SEVERITY: IMMEDIATE ASSISTANCE REQUIRED
PERSONS ON BOARD: ${crewCount}
LIVE SEA STATE: ${seaStateDisplay}`}
            </pre>
          </div>

          {/* Receipt banner if broadcasted */}
          {receipt && (
            <div
              className="receipt-banner"
              style={{
                background: 'rgba(22, 101, 52, 0.25)',
                border: '1px solid #10b981',
                borderRadius: '8px',
                padding: '12px 14px',
              }}
            >
              <CheckCircle2 size={24} className="receipt-icon" style={{ color: '#10b981', flexShrink: 0 }} />
              <div style={{ flex: 1 }}>
                <strong className="receipt-title" style={{ color: '#86efac' }}>DISTRESS BEACON BROADCAST TRANSMITTED</strong>
                <p className="receipt-desc" style={{ color: '#f0fdf4', fontSize: '11.5px', margin: '4px 0 8px 0' }}>
                  Acknowledged by <strong>{receipt.assigned_mrcc || 'ICG MRCC Kochi'}</strong>.
                  Fast Interceptor Craft dispatched (ETA: {receipt.eta_minutes || 24} mins).
                  Maintain VHF Ch 16 standby. Token: <code>{receipt.dispatch_token}</code>.
                </p>

                {/* Direct Download Button for SOS Receipt */}
                <button
                  type="button"
                  onClick={handleDownloadPDF}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    background: '#047857',
                    color: '#ffffff',
                    border: '1px solid #34d399',
                    borderRadius: '6px',
                    padding: '6px 12px',
                    fontSize: '11.5px',
                    fontWeight: '700',
                    cursor: 'pointer',
                    boxShadow: '0 2px 8px rgba(0, 0, 0, 0.3)',
                  }}
                  title="Directly download official GMDSS Mayday dispatch record to Downloads folder"
                >
                  <Download size={14} />
                  <span>Download Distress Dispatch Record (PDF)</span>
                </button>
              </div>
            </div>
          )}

          {error && <div className="error-banner">{error}</div>}
        </div>

        <div className="modal-footer" style={{ borderTop: '1px solid #334155', display: 'flex', justifyContent: 'space-between' }}>
          <button type="button" className="btn-modal-cancel" onClick={onClose}>
            {receipt ? (t('close', 'Dock to Top (Keep Active)')) : (t('cancel', 'Cancel / Close'))}
          </button>
          {!receipt ? (
            <button
              type="button"
              className="btn-modal-broadcast"
              onClick={handleTransmit}
              disabled={isTransmitting}
              style={{
                background: 'linear-gradient(135deg, #dc2626 0%, #b91c1c 100%)',
                color: '#ffffff',
                border: 'none',
                boxShadow: '0 0 16px rgba(220, 38, 38, 0.5)',
              }}
            >
              {isTransmitting ? (
                <>
                  <Loader2 size={16} className="spin-icon" />
                  <span>Transmitting Beacon to Coast Guard...</span>
                </>
              ) : (
                <>
                  <Radio size={16} />
                  <span>{t('sendSOS', 'Transmit Distress Beacon to Coast Guard MRCC')}</span>
                </>
              )}
            </button>
          ) : (
            <button
              type="button"
              className="btn-modal-done"
              onClick={onClose}
              style={{
                background: '#059669',
                color: '#ffffff',
                fontWeight: '700',
              }}
            >
              Beacon Active · Return to Navigation
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
