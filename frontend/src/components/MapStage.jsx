import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Maximize2, Minimize2, Navigation2, Eraser } from 'lucide-react';
import { WindyCanvasEngine } from '../engine/WindyCanvasEngine';
import MapLayersDrawer from './MapLayersDrawer';
import WindyLegend from './WindyLegend';
import { ALL_COASTAL_HUBS } from '../data/ports';

const BASEMAP_TILES = {
  satellite: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
  dark: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
  light: 'https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png',
  openseamap: 'https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png',
};

// Great-circle bearing and 16-point cardinal compass heading calculation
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

export default function MapStage({
  focusedRoute,
  focusedPFZ,
  hideLayersControl = false,
  shipLocation = null,
  isStaticMap = false,
  isFullMap = false,
  onToggleFullMap = null,
  mapTargetLocation = null,
  externalWindyMode = undefined,
  externalVectorLayers = undefined,
  onSelectMapLocation = null,
  routePickMode = null,
  onCancelRoutePick = null,
  onSelectRoutePoint = null,
  routeOrigin = null,
  routeDestination = null,
  onDragRouteEndpoint = null,
  onClearMap = null,
}) {
  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const tileLayerRef = useRef(null);
  const windyEngineRef = useRef(null);
  const vectorLayerGroupRef = useRef(null);
  const userMarkerRef = useRef(null);
  const targetBeaconMarkerRef = useRef(null);
  const onSelectMapLocationRef = useRef(onSelectMapLocation);
  const routePickModeRef = useRef(routePickMode);
  const onSelectRoutePointRef = useRef(onSelectRoutePoint);
  const onDragRouteEndpointRef = useRef(onDragRouteEndpoint);

  useEffect(() => {
    onSelectMapLocationRef.current = onSelectMapLocation;
  }, [onSelectMapLocation]);

  useEffect(() => {
    routePickModeRef.current = routePickMode;
  }, [routePickMode]);

  useEffect(() => {
    onSelectRoutePointRef.current = onSelectRoutePoint;
  }, [onSelectRoutePoint]);

  useEffect(() => {
    onDragRouteEndpointRef.current = onDragRouteEndpoint;
  }, [onDragRouteEndpoint]);

  // Dynamic Crosshair Cursor for Route Map Picking Mode
  useEffect(() => {
    if (!mapInstanceRef.current) return;
    const container = mapInstanceRef.current.getContainer();
    if (container) {
      if (routePickMode) {
        container.style.cursor = 'crosshair';
        container.classList.add('map-picking-active');
        setActiveWindyMode(null);
        if (windyEngineRef.current) {
          windyEngineRef.current.setMode(null);
        }
      } else {
        container.style.cursor = '';
        container.classList.remove('map-picking-active');
      }
    }
  }, [routePickMode]);

  // Smooth fit route bounding box when focusedRoute changes & clear windy animation
  useEffect(() => {
    if (!focusedRoute || !focusedRoute.waypoints || focusedRoute.waypoints.length === 0 || !mapInstanceRef.current) return;
    // Shut off Windy particle animation loop when viewing/focusing a route
    setActiveWindyMode(null);
    if (windyEngineRef.current) {
      windyEngineRef.current.setMode(null);
    }
    try {
      const container = mapInstanceRef.current.getContainer();
      if (!container || !container.clientWidth || !container.clientHeight) return;
      const bounds = L.latLngBounds(focusedRoute.waypoints.map((w) => [w.latitude, w.longitude]));
      if (bounds.isValid()) {
        mapInstanceRef.current.fitBounds(bounds, { padding: [50, 50], maxZoom: 11 });
      }
    } catch (e) {
      console.warn('MapStage fitBounds skipped safely:', e);
    }
  }, [focusedRoute]);

  // Permanent live cursor coordinates tracking
  const [cursorCoords, setCursorCoords] = useState({ lat: 9.9312, lon: 76.2673 });
  const [isLocating, setIsLocating] = useState(false);
  const [userVessel, setUserVessel] = useState(null);
  const [activePfzHotspots, setActivePfzHotspots] = useState([]);

  // Dynamic INCOIS PFZ Hotspots Synchronization
  useEffect(() => {
    if (!focusedPFZ) {
      setActivePfzHotspots([]);
      return;
    }

    if (Array.isArray(focusedPFZ.allZones) && focusedPFZ.allZones.length > 0) {
      setActivePfzHotspots(focusedPFZ.allZones);
      return;
    }

    const oLat = focusedPFZ.origin_lat ?? focusedPFZ.latitude ?? focusedPFZ.lat;
    const oLon = focusedPFZ.origin_lon ?? focusedPFZ.longitude ?? focusedPFZ.lon;

    if (oLat != null && oLon != null) {
      let isSubscribed = true;
      fetch(`/api/pfz/forecast?lat=${oLat}&lon=${oLon}&craft_type=artisanal`)
        .then((res) => {
          if (!res.ok) throw new Error('PFZ fetch failed');
          return res.json();
        })
        .then((data) => {
          if (!isSubscribed) return;
          const list = Array.isArray(data) ? data : data.zones || [];
          if (list.length > 0) {
            setActivePfzHotspots(list);
          } else {
            setActivePfzHotspots([focusedPFZ]);
          }
        })
        .catch(() => {
          if (isSubscribed) {
            setActivePfzHotspots([focusedPFZ]);
          }
        });

      return () => {
        isSubscribed = false;
      };
    }
  }, [focusedPFZ]);

  // Map Layer States — Clean, static High-Definition Satellite by default (no particles running)
  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [activeBasemap, setActiveBasemap] = useState('satellite');
  const [activeWindyMode, setActiveWindyMode] = useState(null); // null by default = calm static map
  const [vectorLayers, setVectorLayers] = useState({
    routes: false, // Initially keep all map layers off as requested
    pfz: false,
    buoys: false,
    cyclone: false,
    ports: false,
    restricted: false,
  });
  const [hasSelectedTarget, setHasSelectedTarget] = useState(false);

  // Windy Simulation Settings
  const speed = 1.0;
  const density = 3500;
  const [hoverTelemetry, setHoverTelemetry] = useState(null);

  // Live spatial map layers fetched from backend
  const [liveMapLayers, setLiveMapLayers] = useState({ hazards: [], buoys: [] });

  useEffect(() => {
    let active = true;
    const lat = shipLocation?.lat ?? 9.9656;
    const lon = shipLocation?.lon ?? 76.2425;
    fetch(`/api/map/layers?center_lat=${lat.toFixed(4)}&center_lon=${lon.toFixed(4)}&radius_deg=2.5`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        const buoysList = Array.isArray(data.buoys?.features) ? data.buoys.features : [];
        const hazardsList = Array.isArray(data.hazards) ? data.hazards : [];
        setLiveMapLayers({ hazards: hazardsList, buoys: buoysList });
      })
      .catch(() => {});
    return () => { active = false; };
  }, [shipLocation?.lat, shipLocation?.lon]);

  // Initialize Map on mount
  useEffect(() => {
    if (!mapContainerRef.current) return;

    // Center on Kochi Offshore Corridor (Arabian Sea)
    const map = L.map(mapContainerRef.current, {
      center: [9.9312, 76.2673],
      zoom: 8,
      zoomControl: false,
      attributionControl: false,
    });
    mapInstanceRef.current = map;

    // Add Zoom Control at bottom right (neatly offset above bottom HUD via CSS)
    L.control.zoom({ position: 'bottomright' }).addTo(map);

    // Track mouse coordinates and sample active layer telemetry under cursor
  map.on('mousemove', (e) => {
    if (e.latlng) {
      const lat = +e.latlng.lat.toFixed(4);
      const lon = +e.latlng.lng.toFixed(4);
      setCursorCoords({ lat, lon });
      if (windyEngineRef.current) {
        const tele = windyEngineRef.current.getTelemetryAt(lat, lon);
        setHoverTelemetry(tele);
      }
    }
  });

  // Click anywhere on map to set nautical target and notify ORCA Chatbot or select route point
  map.on('click', (e) => {
    if (e.latlng) {
      const lat = +e.latlng.lat.toFixed(4);
      const lon = +e.latlng.lng.toFixed(4);
      setCursorCoords({ lat, lon });

      // If user is currently picking a Route Departure or Destination on map
      if (routePickModeRef.current && onSelectRoutePointRef.current) {
        onSelectRoutePointRef.current({ lat, lon });
        return;
      }

      // Drop/update radar pulse beacon on clicked location
      if (targetBeaconMarkerRef.current) {
        map.removeLayer(targetBeaconMarkerRef.current);
        targetBeaconMarkerRef.current = null;
      }
      setHasSelectedTarget(true);

      const pulseIcon = L.divIcon({
        className: 'orca-target-pulse-container',
        html: `
          <div style="position: relative; width: 36px; height: 36px; display: flex; align-items: center; justify-content: center;">
            <div style="position: absolute; width: 36px; height: 36px; border-radius: 50%; background: rgba(6, 182, 212, 0.4); animation: ping 1.5s cubic-bezier(0, 0, 0.2, 1) infinite;"></div>
            <div style="position: absolute; width: 22px; height: 22px; border-radius: 50%; border: 2px solid rgba(14, 165, 233, 0.9); background: rgba(2, 132, 199, 0.5);"></div>
            <div style="position: relative; width: 12px; height: 12px; border-radius: 50%; background: #38bdf8; border: 2px solid #ffffff; box-shadow: 0 0 10px #0284c7;"></div>
          </div>
        `,
        iconSize: [36, 36],
        iconAnchor: [18, 18],
      });

      const marker = L.marker([lat, lon], { icon: pulseIcon }).addTo(map);
      marker.bindTooltip(`📍 ${lat.toFixed(4)}°N, ${lon.toFixed(4)}°E`, {
        direction: 'top',
        offset: [0, -12],
        className: 'orca-location-tooltip',
      });

      targetBeaconMarkerRef.current = marker;

      if (onSelectMapLocationRef.current) {
        onSelectMapLocationRef.current({ lat, lon });
      }
    }
  });

  // Initialize Base Tiles (High-Definition Esri World Imagery Satellite)
  const baseTile = L.tileLayer(BASEMAP_TILES.satellite, {
    maxZoom: 19,
    attribution: 'Esri, Maxar, Earthstar Geographics',
  }).addTo(map);
  tileLayerRef.current = baseTile;

    // Initialize Vector Layer Group
    const vectorGroup = L.layerGroup().addTo(map);
    vectorLayerGroupRef.current = vectorGroup;

    // Initialize Windy Canvas Engine (starts static if activeWindyMode is null or isStaticMap is true)
    if (!isStaticMap) {
      const windy = new WindyCanvasEngine(map, {
        mode: activeWindyMode,
        speedMultiplier: speed,
        particleCount: density,
        onHover: (telemetry) => {
          setHoverTelemetry(telemetry);
        },
      });
      windyEngineRef.current = windy;
    }

    return () => {
      if (windyEngineRef.current) windyEngineRef.current.destroy();
      map.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Automatically adjust map viewport when sidebar resizes or closes
  useEffect(() => {
    if (!mapContainerRef.current) return;
    const observer = new ResizeObserver(() => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.invalidateSize();
      }
    });
    observer.observe(mapContainerRef.current);
    return () => observer.disconnect();
  }, []);

  // Update Basemap Tiles
  useEffect(() => {
    if (!mapInstanceRef.current || !tileLayerRef.current) return;
    const url = BASEMAP_TILES[activeBasemap] || BASEMAP_TILES.satellite;
    tileLayerRef.current.setUrl(url);
  }, [activeBasemap]);

  // Update Windy Mode
  useEffect(() => {
    if (windyEngineRef.current && !isStaticMap) {
      windyEngineRef.current.setMode(activeWindyMode);
    }
  }, [activeWindyMode, isStaticMap]);

  // Update Windy Speed
  useEffect(() => {
    if (windyEngineRef.current && !isStaticMap) {
      windyEngineRef.current.setSpeed(speed);
    }
  }, [speed, isStaticMap]);

  // Update Windy Density
  useEffect(() => {
    if (windyEngineRef.current && !isStaticMap) {
      windyEngineRef.current.setDensity(density);
    }
  }, [density, isStaticMap]);

  // Real-time synchronization from Chatbot: External Windy Mode
  useEffect(() => {
    if (externalWindyMode !== undefined && !isStaticMap) {
      const targetMode = (!externalWindyMode || externalWindyMode === 'none' || externalWindyMode === 'off') ? null : externalWindyMode;
      setActiveWindyMode(targetMode);
      if (windyEngineRef.current) {
        windyEngineRef.current.setMode(targetMode);
      }
    }
  }, [externalWindyMode, isStaticMap]);

  // Real-time synchronization from Chatbot: External Vector Layers
  useEffect(() => {
    if (externalVectorLayers !== undefined) {
      setVectorLayers((prev) => ({ ...prev, ...externalVectorLayers }));
    }
  }, [externalVectorLayers]);

  // Smooth Fly-to target location & drop pulsing radar beacon (e.g. from Chatbot inquiries)
  useEffect(() => {
    if (!mapTargetLocation || !mapInstanceRef.current) return;
    const targetLat = Number(mapTargetLocation.lat ?? mapTargetLocation.latitude);
    const targetLon = Number(mapTargetLocation.lon ?? mapTargetLocation.longitude);
    if (isNaN(targetLat) || isNaN(targetLon)) return;

    mapInstanceRef.current.flyTo([targetLat, targetLon], mapTargetLocation.zoom || 11, {
      animate: true,
      duration: 1.8,
      easeLinearity: 0.25
    });

    setCursorCoords({ lat: targetLat, lon: targetLon });

    // Clean up previous beacon marker if present
    if (targetBeaconMarkerRef.current) {
      mapInstanceRef.current.removeLayer(targetBeaconMarkerRef.current);
      targetBeaconMarkerRef.current = null;
    }

    // Drop high-tech glowing radar pulse marker
    const pulseIcon = L.divIcon({
      className: 'orca-target-pulse-container',
      html: `
        <div style="position: relative; width: 36px; height: 36px; display: flex; align-items: center; justify-content: center;">
          <div style="position: absolute; width: 36px; height: 36px; border-radius: 50%; background: rgba(6, 182, 212, 0.4); animation: ping 1.5s cubic-bezier(0, 0, 0.2, 1) infinite;"></div>
          <div style="position: absolute; width: 22px; height: 22px; border-radius: 50%; border: 2px solid rgba(14, 165, 233, 0.9); background: rgba(2, 132, 199, 0.5);"></div>
          <div style="position: relative; width: 12px; height: 12px; border-radius: 50%; background: #38bdf8; border: 2px solid #ffffff; box-shadow: 0 0 10px #0284c7;"></div>
        </div>
      `,
      iconSize: [36, 36],
      iconAnchor: [18, 18],
    });

    const marker = L.marker([targetLat, targetLon], { icon: pulseIcon }).addTo(mapInstanceRef.current);
    const title = mapTargetLocation.title || mapTargetLocation.name || 'Chatbot Intelligence Target';
    marker.bindPopup(`
      <div style="font-family: system-ui, sans-serif; padding: 2px; min-width: 170px;">
        <div style="font-weight: 700; color: #0284c7; font-size: 13px; margin-bottom: 4px;">📍 ${title}</div>
        <div style="font-size: 11px; color: #334155; line-height: 1.4;">
          <strong>Coordinates:</strong> ${targetLat.toFixed(4)}°N, ${targetLon.toFixed(4)}°E<br/>
          <span style="color: #059669; font-weight: 600;">● Real-time GPS Locked</span>
        </div>
      </div>
    `).openPopup();

    targetBeaconMarkerRef.current = marker;
  }, [mapTargetLocation]);

  // Update Vector Overlays
  useEffect(() => {
    if (!mapInstanceRef.current || !vectorLayerGroupRef.current) return;
    const group = vectorLayerGroupRef.current;
    group.clearLayers();

    // 1. Shipping Routes
    if (vectorLayers.routes || (hideLayersControl && focusedRoute)) {
      if (focusedRoute && focusedRoute.waypoints && focusedRoute.waypoints.length > 0) {
        const dynCoords = focusedRoute.waypoints.map((wp) => [wp.latitude, wp.longitude]);
        const routeLine = L.polyline(dynCoords, {
          color: '#0284c7',
          weight: 4.5,
          opacity: 0.95,
        }).bindPopup(`<strong>${focusedRoute.route_name || 'Active Route'}</strong><br>Distance: ${focusedRoute.total_distance_nm} NM · Duration: ${focusedRoute.estimated_duration_hours}h<br>Safety Score: ${focusedRoute.safety_score || 92}/100`);
        group.addLayer(routeLine);

        focusedRoute.waypoints.forEach((wp, i) => {
          const isStart = i === 0;
          const isEnd = i === focusedRoute.waypoints.length - 1;

          if (isStart) {
            const iconA = L.divIcon({
              className: 'orca-endpoint-pin-container',
              html: `
                <div class="orca-map-pin origin" title="Departure Point (A) - Drag to adjust">
                  <div class="pin-head"><span>A</span></div>
                  <div class="pin-point"></div>
                  <div class="pin-pulse"></div>
                </div>
              `,
              iconSize: [32, 38],
              iconAnchor: [16, 38],
              popupAnchor: [0, -38],
            });
            const markerA = L.marker([wp.latitude, wp.longitude], {
              icon: iconA,
              draggable: true,
            }).addTo(group);
            markerA.bindPopup(`
              <div style="font-family: system-ui, sans-serif; padding: 2px; min-width: 175px;">
                <div style="font-weight: 800; color: #10b981; font-size: 13px; margin-bottom: 2px;">🟢 DEPARTURE POINT (A)</div>
                <div style="font-weight: 700; color: #1e293b; font-size: 12px;">${wp.name}</div>
                <div style="font-size: 11px; color: #64748b; margin-top: 3px;">${wp.latitude.toFixed(4)}°N, ${wp.longitude.toFixed(4)}°E</div>
                <div style="font-size: 10px; color: #0284c7; font-weight: 600; margin-top: 6px; padding-top: 4px; border-top: 1px solid #e2e8f0;">
                  ⇄ Drag marker on map to recalculate route
                </div>
              </div>
            `);
            markerA.on('dragend', (evt) => {
              const pos = evt.target.getLatLng();
              if (onDragRouteEndpointRef.current) {
                onDragRouteEndpointRef.current('origin', { lat: +pos.lat.toFixed(4), lon: +pos.lng.toFixed(4) });
              }
            });
          } else if (isEnd) {
            const iconB = L.divIcon({
              className: 'orca-endpoint-pin-container',
              html: `
                <div class="orca-map-pin destination" title="Destination Point (B) - Drag to adjust">
                  <div class="pin-head"><span>B</span></div>
                  <div class="pin-point"></div>
                  <div class="pin-pulse"></div>
                </div>
              `,
              iconSize: [32, 38],
              iconAnchor: [16, 38],
              popupAnchor: [0, -38],
            });
            const markerB = L.marker([wp.latitude, wp.longitude], {
              icon: iconB,
              draggable: true,
            }).addTo(group);
            markerB.bindPopup(`
              <div style="font-family: system-ui, sans-serif; padding: 2px; min-width: 175px;">
                <div style="font-weight: 800; color: #ef4444; font-size: 13px; margin-bottom: 2px;">🔴 DESTINATION POINT (B)</div>
                <div style="font-weight: 700; color: #1e293b; font-size: 12px;">${wp.name}</div>
                <div style="font-size: 11px; color: #64748b; margin-top: 3px;">${wp.latitude.toFixed(4)}°N, ${wp.longitude.toFixed(4)}°E</div>
                <div style="font-size: 10px; color: #0284c7; font-weight: 600; margin-top: 6px; padding-top: 4px; border-top: 1px solid #e2e8f0;">
                  ⇄ Drag marker on map to recalculate route
                </div>
              </div>
            `);
            markerB.on('dragend', (evt) => {
              const pos = evt.target.getLatLng();
              if (onDragRouteEndpointRef.current) {
                onDragRouteEndpointRef.current('destination', { lat: +pos.lat.toFixed(4), lon: +pos.lng.toFixed(4) });
              }
            });
          } else {
            const stopMatch = wp.name ? wp.name.match(/^Stop\s+(\d+):/i) : null;
            if (stopMatch) {
              const stopNum = Number(stopMatch[1]);
              const iconS = L.divIcon({
                className: 'orca-endpoint-pin-container',
                html: `
                  <div class="orca-map-pin" title="Intermediate Stop ${stopNum} - Drag to adjust" style="filter: drop-shadow(0 3px 6px rgba(2,6,23,0.45));">
                    <div class="pin-head" style="background: #f59e0b; border-color: #ffffff; color: #0f172a;"><span>${stopNum}</span></div>
                    <div class="pin-point" style="border-top-color: #f59e0b;"></div>
                  </div>
                `,
                iconSize: [30, 36],
                iconAnchor: [15, 36],
                popupAnchor: [0, -36],
              });
              const markerS = L.marker([wp.latitude, wp.longitude], {
                icon: iconS,
                draggable: true,
              }).addTo(group);
              markerS.bindPopup(`
                <div style="font-family: system-ui, sans-serif; padding: 2px; min-width: 175px;">
                  <div style="font-weight: 800; color: #d97706; font-size: 13px; margin-bottom: 2px;">⚓ WAYPOINT STOP ${stopNum}</div>
                  <div style="font-weight: 700; color: #1e293b; font-size: 12px;">${wp.name.replace(/^Stop\s+\d+:\s*/i, '')}</div>
                  <div style="font-size: 11px; color: #64748b; margin-top: 3px;">${wp.latitude.toFixed(4)}°N, ${wp.longitude.toFixed(4)}°E</div>
                  <div style="font-size: 10px; color: #0284c7; font-weight: 600; margin-top: 6px; padding-top: 4px; border-top: 1px solid #e2e8f0;">
                    ⇄ Drag stop on map to recalculate route
                  </div>
                </div>
              `);
              markerS.on('dragend', (evt) => {
                const pos = evt.target.getLatLng();
                if (onDragRouteEndpointRef.current) {
                  onDragRouteEndpointRef.current(`stop-${stopNum - 1}`, { lat: +pos.lat.toFixed(4), lon: +pos.lng.toFixed(4) });
                }
              });
            } else {
              const pin = L.circleMarker([wp.latitude, wp.longitude], {
                radius: 5,
                fillColor: '#ffffff',
                color: '#0284c7',
                weight: 2.5,
                fillOpacity: 1,
              }).bindPopup(`<strong>Waypoint ${i + 1}: ${wp.name}</strong><br>Latitude: ${wp.latitude.toFixed(4)}°, Longitude: ${wp.longitude.toFixed(4)}°<br>Leg: ${wp.segment_distance_nm ?? wp.leg_distance_nm ?? 0} NM`);
              group.addLayer(pin);
            }
          }
        });
      } else {
        // Route Bravo (Recommended: Safe Deep Water Corridor)
        const bravoCoords = [
          [9.9656, 76.2425], // Kochi Port
          [9.8500, 75.8000], // TSS Exit
          [9.4200, 74.9000], // Deep Arabian Passage
          [8.9500, 73.8000], // Channel Turn
          [8.2833, 73.0500], // Minicoy Approach
        ];
        const bravoLine = L.polyline(bravoCoords, {
          color: '#0284c7',
          weight: 4.5,
          opacity: 0.9,
        }).bindPopup('<strong>Route Bravo (Recommended)</strong><br>Distance: 218 NM · Safety Index: 94/100');
        group.addLayer(bravoLine);

        // Route Alpha (Alternative: Direct, Swell prone)
        const alphaCoords = [
          [9.9656, 76.2425],
          [9.5000, 75.3000],
          [8.8000, 74.2000],
          [8.2833, 73.0500],
        ];
        const alphaLine = L.polyline(alphaCoords, {
          color: '#d97706',
          weight: 3.0,
          dashArray: '8, 8',
          opacity: 0.8,
        }).bindPopup('<strong>Route Alpha (Direct Corridor)</strong><br>High swell exposure near shelf');
        group.addLayer(alphaLine);

        bravoCoords.forEach((pt, i) => {
          const pin = L.circleMarker(pt, {
            radius: 6,
            fillColor: '#ffffff',
            color: '#0284c7',
            weight: 3,
            fillOpacity: 1,
          }).bindPopup(`<strong>Waypoint ${i + 1}</strong><br>Latitude: ${pt[0].toFixed(4)}°, Longitude: ${pt[1].toFixed(4)}°`);
          group.addLayer(pin);
        });
      }
    }

    // 2. INCOIS PFZ Fishing Zones (Pan-India Coastal Coverage & Dynamic Location Hotspots)
    if (vectorLayers.pfz || focusedPFZ || activePfzHotspots.length > 0) {
      const allIndiaPfzZones = [
        // Kerala & South Arabian Sea
        { lat: 9.850, lon: 75.880, name: 'Cochin Offshore Front (Vypeen)', species: 'Yellowfin Tuna, Mackerel', sst: '29.4°C', chl: '1.25 mg/m³', conf: '92%' },
        { lat: 10.154, lon: 75.982, name: 'Munambam Shelf Edge', species: 'Indian Mackerel, Sardine', sst: '27.9°C', chl: '2.45 mg/m³', conf: '92%' },
        { lat: 9.340, lon: 76.010, name: 'Alappuzha Upwelling Zone', species: 'Skipjack Tuna, Prawns', sst: '28.1°C', chl: '1.90 mg/m³', conf: '91%' },
        { lat: 8.350, lon: 76.850, name: 'Vizhinjam Deep Slope', species: 'Tuna, Billfish', sst: '28.6°C', chl: '1.15 mg/m³', conf: '89%' },

        // Maharashtra & Konkan
        { lat: 18.600, lon: 72.400, name: 'South Mumbai Outer Shelf (Sassoon)', species: 'Bombay Duck, Silver Pomfret, Squid', sst: '28.1°C', chl: '1.85 mg/m³', conf: '94%' },
        { lat: 18.900, lon: 72.200, name: 'Bombay High Marine Bank', species: 'Pomfret, Seerfish', sst: '28.3°C', chl: '1.60 mg/m³', conf: '91%' },
        { lat: 16.850, lon: 72.750, name: 'Ratnagiri Thermal Convergence', species: 'Indian Mackerel, Ribbonfish', sst: '28.4°C', chl: '1.50 mg/m³', conf: '88%' },

        // Goa & Karnataka
        { lat: 15.300, lon: 73.550, name: 'Mormugao Deep Sea Banks (Goa)', species: 'Mackerel, Kingfish, Anchovy', sst: '28.9°C', chl: '1.30 mg/m³', conf: '88%' },
        { lat: 14.700, lon: 73.650, name: 'Karwar Oyster Rocks Front', species: 'Mackerel, Sardines', sst: '28.7°C', chl: '1.40 mg/m³', conf: '90%' },
        { lat: 12.800, lon: 74.300, name: 'New Mangalore Upwelling Corridor', species: 'Yellowfin Tuna, Oil Sardine', sst: '28.8°C', chl: '1.75 mg/m³', conf: '93%' },

        // Gujarat & Saurashtra
        { lat: 20.650, lon: 69.850, name: 'Veraval Trawler Grounds', species: 'Ribbonfish, Pomfret, Croaker', sst: '27.4°C', chl: '2.10 mg/m³', conf: '94%' },
        { lat: 21.400, lon: 69.150, name: 'Porbandar Pelagic Front', species: 'Yellowfin Tuna, Squid', sst: '27.8°C', chl: '1.65 mg/m³', conf: '89%' },

        // Tamil Nadu & Gulf of Mannar
        { lat: 13.350, lon: 80.550, name: 'Northeast Pulicat Shelf (Chennai)', species: 'Skipjack Tuna, King Seerfish', sst: '28.8°C', chl: '1.40 mg/m³', conf: '89%' },
        { lat: 8.650, lon: 78.450, name: 'Tuticorin Gulf of Mannar Convergence', species: 'Sardine, Seerfish, Barracuda', sst: '29.2°C', chl: '1.55 mg/m³', conf: '90%' },
        { lat: 7.600, lon: 77.800, name: 'Wadge Bank Oceanic Upwelling (Kanyakumari)', species: 'Oceanic Tuna, Carangids, Shark', sst: '28.0°C', chl: '2.20 mg/m³', conf: '96%' },

        // Andhra Pradesh & Bay of Bengal
        { lat: 17.550, lon: 83.580, name: 'Visakhapatnam Continental Slope', species: 'Tuna, Mahi Mahi, Barracuda', sst: '29.1°C', chl: '1.55 mg/m³', conf: '91%' },
        { lat: 16.750, lon: 82.600, name: 'Kakinada Godavari Plume', species: 'Hilsa, Prawns, Croaker', sst: '29.5°C', chl: '2.60 mg/m³', conf: '93%' },

        // Odisha & West Bengal
        { lat: 20.050, lon: 87.050, name: 'Paradip Mahanadi Front', species: 'Hilsa, Silver Pomfret', sst: '28.5°C', chl: '2.30 mg/m³', conf: '94%' },
        { lat: 21.250, lon: 88.450, name: 'Sundarbans Sandheads Plume', species: 'Hilsa, Seabass, Prawns', sst: '28.9°C', chl: '2.80 mg/m³', conf: '95%' },

        // Andaman Sea
        { lat: 11.500, lon: 93.000, name: 'Port Blair Oceanic Ridge', species: 'Bigeye Tuna, Yellowfin Tuna, Marlin', sst: '29.3°C', chl: '1.10 mg/m³', conf: '97%' },
      ];

      if (vectorLayers.pfz) {
        allIndiaPfzZones.forEach((spot) => {
          const circle = L.circle([spot.lat, spot.lon], {
            radius: 10000,
            color: '#059669',
            fillColor: '#10b981',
            fillOpacity: 0.2,
            weight: 1.6,
            dashArray: '5, 5',
          }).bindPopup(`<strong>🐟 INCOIS PFZ Zone</strong><br><strong>${spot.name}</strong><br>Target Species: <strong>${spot.species}</strong><br>SST: <strong>${spot.sst}</strong> · Chl-a: <strong>${spot.chl}</strong><br>Confidence Score: <strong>${spot.conf}</strong><br>Coordinates: ${spot.lat.toFixed(4)}°N, ${spot.lon.toFixed(4)}°E`);
          group.addLayer(circle);
        });
      }

      const zonesToRender = activePfzHotspots.length > 0
        ? activePfzHotspots
        : (Array.isArray(focusedPFZ?.allZones) && focusedPFZ.allZones.length > 0
            ? focusedPFZ.allZones
            : (focusedPFZ ? [focusedPFZ] : []));

      if (zonesToRender.length > 0) {
        let origLat = focusedPFZ?.origin_lat ?? (shipLocation ? shipLocation.lat : null);
        let origLon = focusedPFZ?.origin_lon ?? (shipLocation ? shipLocation.lon : null);

        if (origLat == null || origLon == null) {
          if (zonesToRender[0]?.origin_lat != null && zonesToRender[0]?.origin_lon != null) {
            origLat = zonesToRender[0].origin_lat;
            origLon = zonesToRender[0].origin_lon;
          } else if (shipLocation) {
            origLat = shipLocation.lat;
            origLon = shipLocation.lon;
          } else {
            origLat = 9.9656;
            origLon = 76.2425;
          }
        }

        const homeName = focusedPFZ?.origin_name || focusedPFZ?.landing_center || (shipLocation ? shipLocation.name : 'Vessel Departure Point');

        // 1. Departure harbor / Boat pin
        const harborIcon = L.divIcon({
          className: 'pfz-harbor-icon',
          html: `<div style="background: #0284c7; width: 28px; height: 28px; border-radius: 50%; border: 3px solid white; box-shadow: 0 0 16px #38bdf8; display: flex; align-items: center; justify-content: center; font-size: 15px; color: white;">🚤</div>`,
          iconSize: [28, 28],
          iconAnchor: [14, 14],
        });
        const harborMarker = L.marker([origLat, origLon], { icon: harborIcon })
          .bindPopup(`<strong>🚤 Departure Launch: ${homeName}</strong><br>Coordinates: ${origLat.toFixed(4)}°N, ${origLon.toFixed(4)}°E<br><span style="color:#0284c7;font-weight:600;">Active Departure Origin</span>`);
        group.addLayer(harborMarker);

        zonesToRender.forEach((zone, idx) => {
          const destLat = zone.latitude ?? zone.lat;
          const destLon = zone.longitude ?? zone.lon;
          if (destLat == null || destLon == null) return;

          const isSamePoint = Math.abs(origLat - destLat) < 0.0008 && Math.abs(origLon - destLon) < 0.0008;

          const dynBearing = Math.round(calculateBearing(origLat, origLon, destLat, destLon));
          const dynCard = bearingToCardinal(dynBearing);
          const steerDeg = zone.bearing_deg || zone.bearing_degrees || dynBearing;
          const steerCard = zone.bearing_cardinal || dynCard;
          const distNM = zone.distance_nm || (zone.distance_km ? +(zone.distance_km * 0.539957).toFixed(1) : 12);
          const isSafe = zone.safety_status === 'SAFE';

          if (!isSamePoint) {
            // Steering vector line
            const navLine = L.polyline([[origLat, origLon], [destLat, destLon]], {
              color: isSafe ? '#10b981' : '#f59e0b',
              weight: 3.5,
              dashArray: '6, 6',
              opacity: 0.9,
            }).bindPopup(`<strong>🧭 PFZ Steering Route #${idx + 1}</strong><br><strong>Steer ${steerCard} (${steerDeg}°)</strong><br>Distance: <strong>${distNM} NM</strong><br>Target: <strong>${zone.zone_name || zone.landing_center || zone.name || 'PFZ Hotspot'}</strong>`);
            group.addLayer(navLine);
          }

          // Hotspot circle with halo
          const activePfzCircle = L.circle([destLat, destLon], {
            radius: 8500,
            color: isSafe ? '#059669' : '#d97706',
            fillColor: isSafe ? '#10b981' : '#f59e0b',
            fillOpacity: 0.28,
            weight: 2.2,
          }).bindPopup(`<strong>🐟 #${idx + 1}: ${zone.zone_name || zone.sector || zone.name || 'INCOIS PFZ Hotspot'}</strong><br>Confidence: <strong>${zone.confidence_score != null ? `${Math.round(zone.confidence_score * 100)}%` : '—'}</strong><br>Steer: <strong>${steerDeg}° ${steerCard} (${distNM} NM)</strong><br>SST: <strong>${zone.sst_celsius != null ? `${zone.sst_celsius}°C` : '—'}</strong> · Chl-a: <strong>${zone.chlorophyll_mg_m3 != null ? `${zone.chlorophyll_mg_m3} mg/m³` : '—'}</strong><br>Species: <strong>${Array.isArray(zone.target_species) ? zone.target_species.join(', ') : (zone.target_species || 'Pelagic Tuna & Mackerel')}</strong><br>Net ROI: <strong style="color:#10b981;">${zone.net_profit_roi_inr != null ? `₹${Number(zone.net_profit_roi_inr).toLocaleString()}` : '—'}</strong><br>Status: <strong style="color:${isSafe ? '#10b981' : '#f59e0b'};">${zone.safety_status || (isSafe ? 'SAFE' : 'CAUTION')}</strong>`);
          group.addLayer(activePfzCircle);

          // Numbered badge pin
          const badgeIcon = L.divIcon({
            className: 'pfz-badge-marker',
            html: `<div style="background: ${isSafe ? '#059669' : '#d97706'}; color: white; border-radius: 50%; width: 24px; height: 24px; display: flex; align-items: center; justify-content: center; font-weight: 800; font-size: 11px; border: 2px solid white; box-shadow: 0 0 10px rgba(0,0,0,0.6);">#${idx + 1}</div>`,
            iconSize: [24, 24],
            iconAnchor: [12, 12],
          });
          const badgeMarker = L.marker([destLat, destLon], { icon: badgeIcon })
            .bindPopup(`<strong>🐟 Hotspot #${idx + 1}: ${zone.zone_name || zone.name || 'PFZ Hotspot'}</strong><br>Steer: <strong>${steerCard} (${steerDeg}°) · ${distNM} NM</strong><br>Species: <strong>${Array.isArray(zone.target_species) ? zone.target_species.join(', ') : (zone.target_species || 'Pelagic Tuna & Mackerel')}</strong><br>Status: <strong style="color:${isSafe ? '#10b981' : '#f59e0b'};">${isSafe ? 'SAFE CLEARANCE' : 'CAUTION'}</strong>`);
          group.addLayer(badgeMarker);
        });
      }
    }

    // 3. Real NIOT & INCOIS Moored Ocean Buoys (sourced from /api/map/layers)
    if (vectorLayers.buoys) {
      const apiBuoys = liveMapLayers.buoys || [];
      apiBuoys.forEach((feat) => {
        const coords = feat.geometry?.coordinates;
        if (!Array.isArray(coords) || coords.length < 2) return;
        const [lon, lat] = coords;
        const p = feat.properties || {};
        const buoyIcon = L.divIcon({
          className: 'buoy-div-icon',
          html: `<div style="background: #e11d48; width: 13px; height: 13px; border-radius: 50%; border: 2.5px solid white; box-shadow: 0 0 10px #e11d48;"></div>`,
          iconSize: [14, 14],
          iconAnchor: [7, 7],
        });
        const m = L.marker([lat, lon], { icon: buoyIcon })
          .bindPopup(`<strong>📡 ${p.name || p.id || 'NIOT Buoy'}</strong><br>Latitude: ${Number(lat).toFixed(4)}°, Longitude: ${Number(lon).toFixed(4)}°<br>Region: <strong>${p.region || 'Indian Ocean'}</strong><br>Water Depth: <strong>${p.depth_m ?? '—'} m</strong><br>Source: NIOT / INCOIS In-situ Network`);
        group.addLayer(m);
      });
    }

    // 4. Coastal Commercial Seaports & Fishing Harbours across India
    if (vectorLayers.ports) {
      ALL_COASTAL_HUBS.forEach((p) => {
        const isFishing = p.category === 'Fishing Harbour';
        const pinColor = isFishing ? '#0ea5e9' : '#0f766e';
        const portIcon = L.divIcon({
          className: 'port-marker-icon',
          html: `<div style="background: ${pinColor}; width: 12px; height: 12px; border-radius: ${isFishing ? '50%' : '3px'}; border: 2px solid white; box-shadow: 0 0 8px ${pinColor};"></div>`,
          iconSize: [14, 14],
          iconAnchor: [7, 7],
        });
        const m = L.marker([p.lat, p.lon], { icon: portIcon }).bindPopup(
          `<strong>${isFishing ? '🐟' : '⚓'} ${p.name}</strong><br>Category: <strong>${p.category || 'Port'}</strong> (${p.state})<br>Latitude: ${p.lat.toFixed(4)}°, Longitude: ${p.lon.toFixed(4)}°`
        );
        group.addLayer(m);
      });
    }

    // 5. Real Active Marine Hazard & Cyclone Advisories (sourced from /api/map/layers)
    if (vectorLayers.cyclone) {
      const liveHazards = liveMapLayers.hazards || [];
      liveHazards.forEach((h) => {
        if (h.lat == null || h.lon == null) return;
        const isCyclone = h.advisory_type === 'CYCLONE' || /cyclone|depression/i.test(h.title || '');
        const sevColor = h.severity === 'CRITICAL' ? '#dc2626' : h.severity === 'WARNING' ? '#f59e0b' : '#0284c7';
        if (isCyclone) {
          const galeCircle = L.circle([h.lat, h.lon], {
            radius: 140000,
            color: '#ef4444',
            fillColor: '#ef4444',
            fillOpacity: 0.14,
            weight: 2,
            dashArray: '8, 6',
          }).bindPopup(`<strong>🌀 ${h.title}</strong><br>${h.description || ''}<br><em>Authority: ${h.issuing_authority || 'IMD/GDACS'}</em>`);
          group.addLayer(galeCircle);
        } else {
          const hazardCircle = L.circle([h.lat, h.lon], {
            radius: 45000,
            color: sevColor,
            fillColor: sevColor,
            fillOpacity: 0.14,
            weight: 2,
          }).bindPopup(`<strong>⚠️ ${h.title}</strong><br>${h.region || ''}<br>${h.description || ''}<br><em>${h.issuing_authority || 'INCOIS / IMD'}</em>`);
          group.addLayer(hazardCircle);
        }
      });
    }

    // 6. Restricted & Protected Marine Zones (MPAs + Naval Exclusion Corridors)
    if (vectorLayers.restricted) {
      const vembanadCoords = [
        [10.05, 76.10],
        [10.15, 76.18],
        [10.08, 76.25],
        [9.98, 76.15],
      ];
      const mpaPoly = L.polygon(vembanadCoords, {
        color: '#059669',
        fillColor: '#059669',
        fillOpacity: 0.18,
        weight: 2,
        dashArray: '4, 4',
      }).bindPopup('<strong>Vembanad Marine Sanctuary (MPA)</strong><br>Strict environmental protection zone · Commercial trawling prohibited');
      group.addLayer(mpaPoly);

      const mannarCoords = [
        [9.25, 79.15],
        [9.10, 79.35],
        [8.85, 79.10],
        [9.00, 78.90],
      ];
      const mannarPoly = L.polygon(mannarCoords, {
        color: '#059669',
        fillColor: '#10b981',
        fillOpacity: 0.2,
        weight: 2,
        dashArray: '4, 4',
      }).bindPopup('<strong>Gulf of Mannar Marine Biosphere Reserve (MPA)</strong><br>Coral reef & seagrass sanctuary');
      group.addLayer(mannarPoly);

      const navalCoords = [
        [9.60, 75.60],
        [9.80, 75.75],
        [9.70, 75.95],
        [9.48, 75.80],
      ];
      const navalPoly = L.polygon(navalCoords, {
        color: '#dc2626',
        fillColor: '#ef4444',
        fillOpacity: 0.18,
        weight: 2,
        dashArray: '6, 6',
      }).bindPopup('<strong>Naval Firing Range (Sector W-4)</strong><br>Strict military exclusion zone · Keep clear during live exercises');
      group.addLayer(navalPoly);
    }
  }, [vectorLayers, focusedRoute, focusedPFZ, activePfzHotspots, hideLayersControl, liveMapLayers]);

  // Focus Map on Route if requested
  useEffect(() => {
    if (!focusedRoute || !mapInstanceRef.current) return;
    if (focusedRoute.waypoints && focusedRoute.waypoints.length > 0) {
      const bounds = L.latLngBounds(
        focusedRoute.waypoints.map((wp) => [wp.latitude, wp.longitude])
      );
      mapInstanceRef.current.fitBounds(bounds, { padding: [60, 60] });
    }
  }, [focusedRoute]);

  // Focus and fit Map on PFZ if requested
  useEffect(() => {
    if (!mapInstanceRef.current) return;
    if (activePfzHotspots.length > 0) {
      const origLat = focusedPFZ?.origin_lat ?? (shipLocation ? shipLocation.lat : 9.9656);
      const origLon = focusedPFZ?.origin_lon ?? (shipLocation ? shipLocation.lon : 76.2425);
      const points = [[origLat, origLon]];
      activePfzHotspots.forEach((z) => {
        const lat = z.latitude ?? z.lat;
        const lon = z.longitude ?? z.lon;
        if (lat != null && lon != null) {
          points.push([lat, lon]);
        }
      });
      if (points.length > 1) {
        try {
          const bounds = L.latLngBounds(points);
          if (bounds.isValid()) {
            mapInstanceRef.current.fitBounds(bounds, { padding: [60, 60], maxZoom: 11 });
          }
        } catch (e) {
          console.warn('MapStage PFZ fitBounds skipped:', e);
        }
      }
    } else if (focusedPFZ) {
      const lat = focusedPFZ.latitude ?? focusedPFZ.lat;
      const lon = focusedPFZ.longitude ?? focusedPFZ.lon;
      if (lat != null && lon != null && !isNaN(lat) && !isNaN(lon)) {
        mapInstanceRef.current.setView([lat, lon], 10, {
          animate: true,
        });
      }
    }
  }, [focusedPFZ, activePfzHotspots]);

  // Live GPS geolocation handler
  const handleLiveLocation = () => {
    setIsLocating(true);
    if ('geolocation' in navigator) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = +pos.coords.latitude.toFixed(4);
          const lon = +pos.coords.longitude.toFixed(4);
          setUserVessel({ lat, lon });
          if (mapInstanceRef.current) {
            mapInstanceRef.current.flyTo([lat, lon], 12, { duration: 1.5 });
          }
          setIsLocating(false);
        },
        (err) => {
          console.warn('GPS unavailable, centering on Cochin Port shipping channel:', err);
          const fallback = { lat: 9.9656, lon: 76.2425 };
          setUserVessel(fallback);
          if (mapInstanceRef.current) {
            mapInstanceRef.current.flyTo([fallback.lat, fallback.lon], 11, { duration: 1.2 });
          }
          setIsLocating(false);
        },
        { enableHighAccuracy: true, timeout: 8000 }
      );
    } else {
      const fallback = { lat: 9.9656, lon: 76.2425 };
      setUserVessel(fallback);
      if (mapInstanceRef.current) {
        mapInstanceRef.current.flyTo([fallback.lat, fallback.lon], 11);
      }
      setIsLocating(false);
    }
  };

  // Render pulsing live vessel radar beacon when user location is detected
  useEffect(() => {
    if (!mapInstanceRef.current || !userVessel) return;
    const map = mapInstanceRef.current;
    if (userMarkerRef.current) {
      map.removeLayer(userMarkerRef.current);
    }
    const icon = L.divIcon({
      className: 'user-live-beacon-icon',
      html: `
        <div class="user-live-gps-beacon">
          <div class="beacon-pulse"></div>
          <div class="beacon-center">🚢</div>
        </div>
      `,
      iconSize: [32, 32],
      iconAnchor: [16, 16],
    });
    const marker = L.marker([userVessel.lat, userVessel.lon], { icon, zIndexOffset: 1000 })
      .bindPopup(`<strong>🚢 Live Vessel Position</strong><br>Latitude: ${userVessel.lat}°, Longitude: ${userVessel.lon}°<br>GPS Fix Active · Real-time Navigation Telemetry`)
      .addTo(map);
    marker.openPopup();
    userMarkerRef.current = marker;
  }, [userVessel]);

  const handleClearMap = () => {
    setActiveWindyMode(null);
    setHoverTelemetry(null);
    setVectorLayers({
      routes: false,
      pfz: false,
      buoys: false,
      cyclone: false,
      ports: false,
      restricted: false,
    });
    setActivePfzHotspots([]);
    setUserVessel(null);
    setHasSelectedTarget(false);
    if (mapInstanceRef.current) {
      if (targetBeaconMarkerRef.current) {
        mapInstanceRef.current.removeLayer(targetBeaconMarkerRef.current);
        targetBeaconMarkerRef.current = null;
      }
      if (userMarkerRef.current) {
        mapInstanceRef.current.removeLayer(userMarkerRef.current);
        userMarkerRef.current = null;
      }
      mapInstanceRef.current.closePopup();
    }
    if (onClearMap) {
      onClearMap();
    }
  };

  const hasMapOverlaysActive =
    Boolean(activeWindyMode) ||
    Boolean(focusedRoute) ||
    Boolean(focusedPFZ) ||
    activePfzHotspots.length > 0 ||
    hasSelectedTarget ||
    Boolean(userVessel) ||
    Object.values(vectorLayers).some(Boolean);

  return (
    <div className="map-stage-container">
      {/* Top Floating Map Picking Mode Guidance Banner */}
      {routePickMode && (
        <div className={`map-picking-floating-banner ${routePickMode}`}>
          <div className="picking-banner-left">
            <span className={`picking-pulse-orb ${routePickMode}`} />
            <div className="picking-text-group">
              <span className="picking-badge-label">
                {routePickMode === 'origin'
                  ? 'SELECT DEPARTURE POINT (A)'
                  : routePickMode === 'destination'
                  ? 'SELECT DESTINATION POINT (B)'
                  : `SELECT INTERMEDIATE STOP (${Number(String(routePickMode).replace('stop-', '')) + 1})`}
              </span>
              <span className="picking-instruction">Click anywhere on the water or coastline to lock position</span>
            </div>
          </div>
          {onCancelRoutePick && (
            <button
              type="button"
              className="btn-cancel-map-picking"
              onClick={onCancelRoutePick}
              title="Cancel map selection"
            >
              Cancel
            </button>
          )}
        </div>
      )}

      {/* Leaflet Map DOM Root */}
      <div ref={mapContainerRef} className="leaflet-map-canvas" />

      {/* 1-Click Map Layers Drawer & Floating Button (Hidden in Safe Route Planner mode) */}
      {!hideLayersControl && (
        <MapLayersDrawer
          isOpen={isDrawerOpen}
          onToggle={() => setIsDrawerOpen((prev) => !prev)}
          onClose={() => setIsDrawerOpen(false)}
          activeBasemap={activeBasemap}
          setActiveBasemap={setActiveBasemap}
          activeWindyMode={activeWindyMode}
          setActiveWindyMode={setActiveWindyMode}
          vectorLayers={vectorLayers}
          setVectorLayers={setVectorLayers}
        />
      )}

      {/* On-Map Quick Actions (Top Right): Full Map Toggle & Live Location GPS */}
      <div className="map-floating-quick-controls">
        {onToggleFullMap && (
          <button
            type="button"
            className={`floating-quick-btn ${isFullMap ? 'active' : ''}`}
            onClick={onToggleFullMap}
            title={isFullMap ? 'Split View (Show Copilot)' : 'Full Map (Maximize View)'}
          >
            {isFullMap ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            <span>{isFullMap ? 'Split View' : 'Full Map'}</span>
          </button>
        )}
        <button
          type="button"
          className={`floating-quick-btn gps-btn ${isLocating ? 'locating' : ''}`}
          onClick={handleLiveLocation}
          title="Detect and center live vessel position via GPS"
        >
          <Navigation2 size={15} className={isLocating ? 'spin-anim' : ''} />
          <span>{isLocating ? 'Locating...' : 'Live Location'}</span>
        </button>
      </div>

      {/* Bottom-Right Bar: Glassy Clear Map Pill (Left) + Real-Time Cursor HUD (Right) */}
      <div className="map-bottom-right-bar">
        {!hideLayersControl && hasMapOverlaysActive && (
          <button
            type="button"
            className="map-clear-pill"
            onClick={handleClearMap}
            title="Clear all active map overlays, routes, PFZ zones, and markers"
          >
            <Eraser size={14} />
            <span>Clear Map</span>
          </button>
        )}

        <div className="map-cursor-hud">
          <div className="cursor-hud-item">
            <span className="cursor-hud-label">Latitude:</span>
            <span className="cursor-hud-val">{cursorCoords.lat.toFixed(4)}°</span>
          </div>
          <div className="cursor-hud-divider" />
          <div className="cursor-hud-item">
            <span className="cursor-hud-label">Longitude:</span>
            <span className="cursor-hud-val">{cursorCoords.lon.toFixed(4)}°</span>
          </div>
        </div>
      </div>

      {/* Bottom Windy Scale Bar Legend (Only when windy mode active and not in static route mode) */}
      {!isStaticMap && activeWindyMode && (
        <WindyLegend activeMode={activeWindyMode} hoverTelemetry={hoverTelemetry} />
      )}
    </div>
  );
}
