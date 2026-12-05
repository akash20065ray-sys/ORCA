import React, { useEffect } from 'react';
import {
  Layers,
  X,
  Wind,
  Waves,
  Compass,
  Fish,
  Shield,
  Anchor,
  Check,
  Radio,
  Thermometer,
  Leaf,
  AlertTriangle,
} from 'lucide-react';

export default function MapLayersDrawer({
  isOpen,
  onToggle,
  onClose,
  activeBasemap,
  setActiveBasemap,
  activeWindyMode,
  setActiveWindyMode,
  vectorLayers,
  setVectorLayers,
}) {
  // Close on Escape key
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && isOpen) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const toggleVector = (key) => {
    setVectorLayers((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  const countActiveLayers = () => {
    let count = 1; // Basemap
    if (activeWindyMode) count++;
    Object.values(vectorLayers).forEach((val) => {
      if (val) count++;
    });
    return count;
  };

  return (
    <>
      {/* 1-Click Floating Map Layers Button */}
      <button
        type="button"
        className={`floating-layers-btn ${isOpen ? 'active' : ''}`}
        onClick={onToggle}
        title="1-Click Toggle Map Layers Drawer"
      >
        <Layers size={18} />
        <span className="btn-label">Map Layers</span>
        <span className="layer-count-badge">{countActiveLayers()}</span>
      </button>

      {/* Backdrop overlay for 1-click outside dismiss */}
      {isOpen && <div className="drawer-backdrop" onClick={onClose} />}

      {/* 1-Click Map Layers Drawer Panel */}
      <div className={`map-layers-drawer ${isOpen ? 'open' : ''}`}>
        <div className="drawer-header">
          <div className="header-title-wrap">
            <Layers size={17} className="title-icon" />
            <h3 className="drawer-title">Map Layers</h3>
          </div>
          <button
            type="button"
            className="drawer-close-btn"
            onClick={onClose}
            title="Close Drawer"
          >
            <X size={17} />
          </button>
        </div>

        <div className="drawer-body">
          {/* Section 1: Basemaps */}
          <div className="drawer-section">
            <div className="section-label">BASEMAP</div>
            <div className="basemap-grid">
              {[
                { id: 'satellite', name: 'Satellite HD' },
                { id: 'dark', name: 'Dark Nav' },
                { id: 'light', name: 'Positron' },
                { id: 'openseamap', name: 'SeaMap' },
              ].map((bm) => (
                <div
                  key={bm.id}
                  className={`basemap-card ${activeBasemap === bm.id ? 'selected' : ''}`}
                  onClick={() => setActiveBasemap(bm.id)}
                >
                  <div className="card-check">
                    {activeBasemap === bm.id && <Check size={12} />}
                  </div>
                  <span className="bm-name">{bm.name}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Section 2: Windy Particle Flow Simulation */}
          <div className="drawer-section">
            <div className="section-label">METEOROLOGY</div>
            <div className="windy-mode-grid">
              {[
                { id: 'wind', label: 'Wind Field', icon: Wind },
                { id: 'waves', label: 'Swell Waves', icon: Waves },
                { id: 'sst', label: 'SST Fronts', icon: Thermometer },
                { id: 'chlorophyll', label: 'Chlorophyll-a', icon: Leaf },
                { id: 'currents', label: 'Currents', icon: Compass },
              ].map((wm) => {
                const IconComponent = wm.icon;
                const isSelected = activeWindyMode === wm.id;
                return (
                  <div
                    key={wm.id}
                    className={`windy-mode-card ${isSelected ? 'selected' : ''}`}
                    onClick={() => setActiveWindyMode(isSelected ? null : wm.id)}
                  >
                    <IconComponent size={15} className="mode-icon" />
                    <span className="mode-title">{wm.label}</span>
                    <div className="mode-pill">{isSelected ? 'On' : 'Off'}</div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Section 3: Streamlined Operational Ocean & Safety Overlays */}
          <div className="drawer-section">
            <div className="section-label">OCEAN OVERLAYS</div>
            <div className="toggle-list">
              {[
                { key: 'routes', label: 'Safe Routes', color: '#38bdf8' },
                { key: 'pfz', label: 'PFZ Zones', color: '#34d399' },
                { key: 'cyclone', label: 'Hazards & Alerts', color: '#f87171' },
                { key: 'buoys', label: 'Ocean Buoys', color: '#fb7185' },
                { key: 'ports', label: 'Ports & Harbours', color: '#2dd4bf' },
                { key: 'restricted', label: 'Restricted Zones', color: '#fbbf24' },
              ].map((layer) => {
                const isEnabled = vectorLayers[layer.key];
                return (
                  <div
                    key={layer.key}
                    className={`toggle-item ${isEnabled ? 'enabled' : ''}`}
                    onClick={() => toggleVector(layer.key)}
                  >
                    <div className="toggle-left">
                      <span className="layer-dot" style={{ backgroundColor: layer.color }} />
                      <span className="layer-name">{layer.label}</span>
                    </div>
                    <div className={`switch-toggle ${isEnabled ? 'on' : 'off'}`}>
                      <span className="switch-handle" />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="drawer-footer">
          <button
            type="button"
            className="btn-drawer-secondary"
            onClick={() => {
              setActiveBasemap('satellite');
              setActiveWindyMode('wind');
              setVectorLayers({
                routes: true,
                pfz: true,
                buoys: true,
                cyclone: true,
                ports: true,
                restricted: true,
              });
            }}
          >
            Reset to Recommended
          </button>
          <button type="button" className="btn-drawer-primary" onClick={onClose}>
            Apply & Close
          </button>
        </div>
      </div>
    </>
  );
}
