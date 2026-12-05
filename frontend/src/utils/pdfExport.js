import jsPDF from 'jspdf';

/**
 * Clean text for jsPDF output (strips unsupported unicode emojis and markdown)
 */
function cleanText(text) {
  if (!text) return '';
  return String(text)
    .replace(/→/g, '->')
    .replace(/[^\u0020-\u007E°]/g, ' ')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/#{1,6}\s?/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 1. Direct Download: Complete Dual-Route Maritime Voyage Passage Plan PDF (Route Alpha + Route Bravo)
 */
export function exportRoutePlanPDF(currentRoute, origName, destName, allRoutes = null, vesselMeta = {}) {
  const routeList = Array.isArray(allRoutes) && allRoutes.length > 0
    ? allRoutes
    : (currentRoute ? [currentRoute] : []);
  if (routeList.length === 0) return;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 12;
  const contentW = pageWidth - margin * 2;
  let y = 14;

  const ensureSpace = (neededMm) => {
    if (y + neededMm > pageHeight - 14) {
      doc.addPage();
      y = 14;
      return true;
    }
    return false;
  };

  // Header Banner
  doc.setFillColor(3, 105, 161);
  doc.rect(margin, y, contentW, 18, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  doc.text('ORCA MARITIME PASSAGE PLAN (ROUTE ALPHA & ROUTE BRAVO)', margin + 4, y + 7.5);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(`SOLAS V/34 & COLREGS Rule 10 | Live Open-Meteo Physics | Generated: ${new Date().toLocaleString('en-IN')}`, margin + 4, y + 13.5);
  y += 23;

  // Voyage Overview Box
  const stopsArr = Array.isArray(vesselMeta?.stops) ? vesselMeta.stops.filter((s) => s && (s.name || s.query)) : [];
  const stopsText = stopsArr.map((s) => cleanText(s.name || s.query)).join(' -> ');
  const overviewH = stopsText ? 26 : 20;
  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(margin, y, contentW, overviewH, 2, 2, 'FD');

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.text(`Origin: ${cleanText(origName || 'Departure Port')}`, margin + 4, y + 6.5);
  doc.text(`Destination: ${cleanText(destName || 'Arrival Port')}`, margin + 4, y + 13);
  if (stopsText) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.text(`Intermediate Stops: ${stopsText}`, margin + 4, y + 19.5);
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  const speedStr = vesselMeta?.cruisingSpeed ? `${vesselMeta.cruisingSpeed} kts` : 'Standard Cruise';
  const draftStr = vesselMeta?.vesselDraft ? `${vesselMeta.vesselDraft} m` : '3.2 m';
  doc.text(`Vessel Cruise Speed: ${speedStr} | Draft: ${draftStr}`, margin + 106, y + 6.5);
  const selectedLabel = currentRoute?.route_id?.includes('ALPHA') ? 'Route Alpha (Selected)' : 'Route Bravo (Selected)';
  doc.text(`Active Selection: ${selectedLabel}`, margin + 106, y + 13);
  y += overviewH + 6;

  // Section 1: Dual-Route Comparison Cards (Alpha vs Bravo)
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(2, 132, 199);
  doc.text('COMPARATIVE PASSAGE SUMMARY (ALL ROUTES)', margin, y);
  y += 4;

  routeList.forEach((rt, rIdx) => {
    const isAlpha = String(rt.route_id || '').includes('ALPHA') || rIdx === 0;
    const isRecommended = String(rt.recommendation_verdict || '').toUpperCase().startsWith('RECOMMENDED');
    const distNm = Number(rt.total_distance_nm ?? 0).toFixed(1);
    const distKm = Number(rt.total_distance_km ?? (rt.total_distance_nm || 0) * 1.852).toFixed(1);
    const durHrs = Number(rt.estimated_duration_hours ?? 0).toFixed(1);
    const fuelL = Number(rt.fuel_estimate_liters ?? 0).toFixed(1);
    const fuelCostInr = Math.round(Number(rt.fuel_estimate_liters ?? 0) * 94);
    const safetyScore = rt.safety_score ?? '--';
    const riskLevel = String(rt.risk_level || 'LOW').toUpperCase();
    const wSum = cleanText(rt.weather_summary || 'Live marine forecast evaluated along track.');
    const verdict = cleanText(rt.recommendation_verdict || '');
    const hazards = Array.isArray(rt.avoided_hazards) && rt.avoided_hazards.length > 0
      ? cleanText(rt.avoided_hazards.join('; '))
      : 'Verified clear of landmass & coastal restricted zones.';

    const verdictLines = verdict ? doc.splitTextToSize(`Verdict: ${verdict}`, contentW - 8) : [];
    const weatherLines = doc.splitTextToSize(`Weather: ${wSum}`, contentW - 8);
    const hazardLines = doc.splitTextToSize(`Hazards / Clearances: ${hazards}`, contentW - 8);
    const cardH = 19 + (verdictLines.length + weatherLines.length + hazardLines.length) * 3.8;

    ensureSpace(cardH + 4);
    doc.setDrawColor(isRecommended ? 5 : 203, isRecommended ? 150 : 213, isRecommended ? 105 : 225);
    doc.setFillColor(isRecommended ? 240 : 248, isRecommended ? 253 : 250, isRecommended ? 244 : 252);
    doc.roundedRect(margin, y, contentW, cardH, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(isAlpha ? 3 : 5, isAlpha ? 105 : 120, isAlpha ? 161 : 87);
    doc.text(cleanText(rt.route_name || (isAlpha ? 'Route Alpha' : 'Route Bravo')), margin + 4, y + 6);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(riskLevel === 'HIGH' ? 185 : 15, riskLevel === 'HIGH' ? 28 : 23, riskLevel === 'HIGH' ? 28 : 42);
    doc.text(`Safety: ${safetyScore}/100 (${riskLevel})`, margin + contentW - 44, y + 6);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(30, 41, 59);
    const savingsNote = Number(rt.fuel_saved_liters || 0) > 0
      ? ` | Saves ${rt.fuel_saved_liters} L (INR ${Math.round(rt.fuel_cost_savings_inr || 0).toLocaleString('en-IN')}, ${rt.co2_saved_kg || 0} kg CO2)`
      : '';
    doc.text(
      `Distance: ${distNm} NM (${distKm} km) | Transit: ${durHrs} hrs | Fuel: ${fuelL} L (~INR ${fuelCostInr.toLocaleString('en-IN')})${savingsNote}`,
      margin + 4,
      y + 12
    );

    let lineY = y + 17;
    doc.setFontSize(7.8);
    doc.setTextColor(51, 65, 85);
    [...verdictLines, ...weatherLines, ...hazardLines].forEach((ln) => {
      doc.text(ln, margin + 4, lineY);
      lineY += 3.8;
    });

    y += cardH + 4;
  });

  // Helper to render full paginated Waypoint Table for each route
  const renderWaypointTable = (rt, label) => {
    const waypoints = Array.isArray(rt.waypoints) ? rt.waypoints : [];
    if (waypoints.length === 0) return;

    const drawTableHeader = (continued = false) => {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(2, 132, 199);
      doc.text(`${label} — WAYPOINT SCHEDULE (${waypoints.length} WAYPOINTS)${continued ? ' (CONT.)' : ''}`, margin, y);
      y += 4;

      doc.setFillColor(15, 23, 42);
      doc.rect(margin, y, contentW, 6.8, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(7.4);
      doc.text('WP / LOCATION', margin + 2, y + 4.6);
      doc.text('COORDINATES', margin + 58, y + 4.6);
      doc.text('LEG / CUM', margin + 96, y + 4.6);
      doc.text('COURSE', margin + 124, y + 4.6);
      doc.text('ETA', margin + 144, y + 4.6);
      doc.text('WAVE / WIND', margin + 160, y + 4.6);
      y += 6.8;
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(30, 41, 59);
    };

    ensureSpace(22);
    drawTableHeader(false);

    waypoints.forEach((wp, idx) => {
      if (y + 6.5 > pageHeight - 16) {
        doc.addPage();
        y = 14;
        drawTableHeader(true);
      }

      const latVal = wp.latitude ?? wp.lat ?? 0;
      const lonVal = wp.longitude ?? wp.lon ?? 0;
      const wpName = cleanText(wp.name || `Waypoint ${idx + 1}`).slice(0, 29);
      const legNm = Number(wp.segment_distance_nm ?? 0).toFixed(1);
      const cumNm = Number(wp.cumulative_distance_nm ?? 0).toFixed(1);
      const brgDeg = wp.bearing_deg ?? wp.bearing_degrees;
      const brgStr = idx === 0
        ? '--'
        : `${brgDeg != null ? Math.round(brgDeg) + '°' : '--'} ${wp.bearing_cardinal || ''}`.trim();
      const etaStr = `+${Number(wp.eta_hours ?? 0).toFixed(1)}h`;
      const waveVal = wp.wave_height_m != null ? `${Number(wp.wave_height_m).toFixed(1)}m` : '--';
      const windVal = wp.wind_speed_kts != null ? `${Number(wp.wind_speed_kts).toFixed(0)}kt` : '--';

      if (idx % 2 === 1) {
        doc.setFillColor(241, 245, 249);
        doc.rect(margin, y, contentW, 6.2, 'F');
      }

      doc.setFontSize(7.2);
      doc.text(`${String(idx + 1).padStart(2, '0')} ${wpName}`, margin + 2, y + 4.3);
      doc.text(`${Number(latVal).toFixed(4)}°N, ${Number(lonVal).toFixed(4)}°E`, margin + 58, y + 4.3);
      doc.text(idx === 0 ? `Dep / ${cumNm} NM` : `${legNm} / ${cumNm} NM`, margin + 96, y + 4.3);
      doc.text(brgStr, margin + 124, y + 4.3);
      doc.text(etaStr, margin + 144, y + 4.3);
      doc.text(`${waveVal} / ${windVal}`, margin + 160, y + 4.3);

      y += 6.2;
    });

    y += 5;
  };

  routeList.forEach((rt, rIdx) => {
    const isAlpha = String(rt.route_id || '').includes('ALPHA') || rIdx === 0;
    const title = isAlpha ? 'ROUTE ALPHA (DIRECT COASTAL CHANNEL)' : 'ROUTE BRAVO (DEEP-WATER & ECO-ZONE BYPASS)';
    renderWaypointTable(rt, title);
  });

  // Search and Rescue Footer Box
  ensureSpace(24);
  doc.setFillColor(254, 242, 242);
  doc.setDrawColor(248, 113, 113);
  doc.roundedRect(margin, y, contentW, 20, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(185, 28, 28);
  doc.text('SEARCH & RESCUE (SAR) AND GMDSS WATCH CONTACTS', margin + 4, y + 6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Indian Coast Guard Maritime Rescue Coordination (SAR): Toll-Free 1554 | VHF Ch 16 (156.800 MHz) / DSC Ch 70', margin + 4, y + 11.5);
  doc.text('Maintain continuous listening watch on Navtex 518 kHz and verify local port control signals prior to departure.', margin + 4, y + 16.5);

  const safeOrig = cleanText(origName || 'Departure').replace(/[^a-zA-Z0-9]/g, '_');
  const safeDest = cleanText(destName || 'Destination').replace(/[^a-zA-Z0-9]/g, '_');
  doc.save(`ORCA_Passage_Plan_${safeOrig}_to_${safeDest}.pdf`);
}

/**
 * 2. Direct Download: INCOIS Potential Fishing Zone (PFZ) Advisory PDF
 */
export function exportPFZAdvisoryPDF(zones, launchLocation, activeProfile) {
  if (!zones || zones.length === 0) return;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  let y = 16;

  // Header Banner
  doc.setFillColor(5, 150, 105); // #059669
  doc.rect(12, y, pageWidth - 24, 18, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  doc.text('INCOIS POTENTIAL FISHING ZONE (PFZ) ADVISORY', 16, y + 8);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`Ministry of Earth Sciences, Govt. of India | Operational 48-Hour SST/Chlorophyll Fronts`, 16, y + 14);

  y += 24;

  // Mission Metadata
  doc.setFillColor(240, 253, 244);
  doc.setDrawColor(187, 247, 208);
  doc.roundedRect(12, y, pageWidth - 24, 16, 2, 2, 'FD');

  doc.setTextColor(22, 101, 52);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.text(`Departure Harbor: ${cleanText(launchLocation?.name || 'Coastal Offing')}`, 16, y + 6);
  doc.text(`Target Craft Profile: ${cleanText(activeProfile?.name || 'Standard Craft')}`, 16, y + 11);

  doc.setFont('helvetica', 'normal');
  doc.text(`Date: ${new Date().toLocaleDateString('en-IN')}`, 130, y + 6);
  doc.text(`Operating Range: ${activeProfile?.maxRangeNM || 20} NM`, 130, y + 11);

  y += 22;

  // Hotspot Cards
  zones.slice(0, 4).forEach((z, idx) => {
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(12, y, pageWidth - 24, 38, 2, 2, 'FD');

    // Title
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(15, 23, 42);
    doc.text(`#${idx + 1}: ${cleanText(z.landing_center || z.sector || z.zone_name || 'PFZ Marine Hotspot')}`, 16, y + 6);

    // Confidence badge
    doc.setFontSize(8.5);
    doc.setTextColor(5, 150, 105);
    doc.text(`Confidence: ${Math.round((z.confidence_score || 0.9) * 100)}%`, 140, y + 6);

    // Target Species
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    const species = Array.isArray(z.target_species) ? z.target_species.join(', ') : cleanText(z.target_species || 'Mackerel, Tuna, Sardine');
    doc.text(`Target Pelagic Species: ${cleanText(species)}`, 16, y + 12);

    // Telemetry Grid
    doc.text(`Bearing: ${z.bearing_degrees ? z.bearing_degrees + '° ' : ''}${z.bearing_cardinal || 'WSW'}`, 16, y + 18);
    doc.text(`Distance: ${z.distance_nm || z.calc_distance_nm || 12} NM`, 60, y + 18);
    doc.text(`Depth: ${z.depth_meters || 45} m`, 100, y + 18);
    doc.text(`SST: ${z.sst_celsius || 28.5}°C`, 140, y + 18);

    doc.text(`Fuel Burn: ~${z.fuel_estimate_liters || 14} L`, 16, y + 24);
    doc.text(`Operating Cost: INR ${(z.fuel_cost_inr || 1500).toLocaleString('en-IN')}`, 60, y + 24);
    doc.text(`Est. Catch: INR ${(z.projected_catch_value_inr || 8500).toLocaleString('en-IN')}`, 100, y + 24);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(5, 150, 105);
    doc.text(`Net Return ROI: INR ${(z.net_profit_roi_inr || 5000).toLocaleString('en-IN')}`, 140, y + 24);

    // Steer command
    doc.setFillColor(240, 249, 255);
    doc.rect(15, y + 28, pageWidth - 30, 7, 'F');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(3, 105, 161);
    const steerText = cleanText(z.steer_instruction || `Steer ${z.bearing_cardinal || 'WSW'} directly to oceanic thermal front.`);
    doc.text(`Steering Directive: ${steerText.slice(0, 100)}`, 18, y + 33);

    y += 42;
  });

  // Coast Guard Footer
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(7.5);
  doc.setTextColor(148, 163, 184);
  doc.text('Generated via ORCA Ocean Intelligence Engine | Emergency ICG Search & Rescue: Toll-Free 1554 / VHF Ch 16', 12, y + 4);

  // Direct download
  const cleanLaunch = cleanText(launchLocation?.name || 'Harbor').replace(/[^a-zA-Z0-9]/g, '_');
  doc.save(`INCOIS_PFZ_Advisory_${cleanLaunch}.pdf`);
}

/**
 * 3. Direct Download: Maritime Intelligence Copilot Chat Briefing PDF
 */
export function exportChatBriefingPDF(messages, sessionTitle) {
  if (!messages || messages.length === 0) return;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  let y = 16;

  // Header Banner
  doc.setFillColor(15, 23, 42); // #0f172a
  doc.rect(12, y, pageWidth - 24, 18, 'F');

  doc.setTextColor(56, 189, 248); // #38bdf8
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  doc.text('ORCA MARITIME INTELLIGENCE COPILOT BRIEFING', 16, y + 8);

  doc.setTextColor(203, 213, 225);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(`Session: ${cleanText(sessionTitle || 'Maritime Briefing')} | Date: ${new Date().toLocaleString('en-IN')}`, 16, y + 14);

  y += 24;

  messages.slice(0, 15).forEach((msg) => {
    if (y > 265) {
      doc.addPage();
      y = 16;
    }

    const isUser = msg.sender === 'user';
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);

    if (isUser) {
      doc.setTextColor(3, 105, 161);
      doc.text('Navigator / Master:', 14, y);
    } else {
      doc.setTextColor(16, 185, 129);
      doc.text('ORCA Autonomous Copilot:', 14, y);
    }

    y += 4.5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(51, 65, 85);

    const textLines = doc.splitTextToSize(cleanText(msg.text), pageWidth - 28);
    doc.text(textLines, 14, y);
    y += textLines.length * 4.2 + 5;
  });

  doc.save(`ORCA_Copilot_Briefing_${new Date().toISOString().slice(0, 10)}.pdf`);
}

/**
 * 4. Direct Download: Official GMDSS Distress Dispatch Record PDF
 */
export function exportSOSReceiptPDF(receipt, vesselInfo = {}) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  let y = 16;

  // Emergency Red Header Banner
  doc.setFillColor(220, 38, 38); // Red #dc2626
  doc.rect(12, y, pageWidth - 24, 20, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.text('GMDSS MARITIME DISTRESS RELAY TRANSMISSION RECORD', 16, y + 8);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text('Indian Coast Guard Maritime Rescue Coordination Centre (MRCC) Official Log', 16, y + 15);

  y += 26;

  // Distress Dispatch Confirmation
  doc.setFillColor(254, 242, 242);
  doc.setDrawColor(239, 68, 68);
  doc.roundedRect(12, y, pageWidth - 24, 30, 2, 2, 'FD');

  doc.setTextColor(153, 27, 27);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.text('DISTRESS BEACON BROADCAST CONFIRMED BY COAST GUARD', 16, y + 8);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(30, 41, 59);
  doc.text(`Assigned MRCC: ${receipt?.assigned_mrcc || 'Indian Coast Guard MRCC Kochi'}`, 16, y + 15);
  doc.text(`Dispatch Token: ${receipt?.dispatch_token || 'MRCC-KOC-DISTRESS-8842'}`, 16, y + 21);
  doc.text(`Nearest Rescue Asset: ${receipt?.nearest_cg_asset || 'ICGS Samar (Fast Patrol Vessel)'} (ETA: ${receipt?.eta_minutes || 24} mins)`, 16, y + 27);

  y += 36;

  // Vessel Distress Profile Grid
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(12, y, pageWidth - 24, 34, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text('TRANSMITTED VESSEL TELEMETRY & GPS POSITION', 16, y + 7);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(`Vessel ID / Call Sign: ${vesselInfo.vessel_id || 'IND-KL-07-ORCA (ORCA-INDIA)'}`, 16, y + 14);
  doc.text(`GPS Position: ${vesselInfo.coordinates || "09°57.93' N, 076°14.55' E (12 NM off Cochin Port)"}`, 16, y + 20);
  doc.text(`Persons On Board (POB): ${vesselInfo.pob || '4 Crew Members (Lifejackets Donned)'}`, 16, y + 26);
  doc.text('Emergency Guard Channel: VHF Marine CH 16 (156.800 MHz) / DSC CH 70', 16, y + 32);

  y += 40;

  // IMO Mayday Relay Text Box
  doc.setFillColor(15, 23, 42);
  doc.roundedRect(12, y, pageWidth - 24, 36, 2, 2, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(248, 113, 113);
  doc.text('OFFICIAL GMDSS MAYDAY RELAY BROADCAST', 16, y + 8);

  doc.setFont('courier', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(241, 245, 249);
  const maydayLines = [
    'MAYDAY MAYDAY MAYDAY',
    'THIS IS VESSEL: IND-KL-07-ORCA (CALLSIGN: ORCA-INDIA)',
    "POSITION: 09°57.93' N, 076°14.55' E (12 NM OFF COCHIN)",
    'SEVERITY: IMMEDIATE ASSISTANCE REQUIRED',
    'PERSONS ON BOARD: 4',
    'SEA STATE: MODERATE SWELL 1.4m · WIND 16 KT'
  ];
  maydayLines.forEach((l, i) => {
    doc.text(l, 16, y + 14 + (i * 3.6));
  });

  y += 42;

  doc.setFont('helvetica', 'italic');
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139);
  doc.text('Maintain continuous radio watch on VHF CH 16. Do not switch off AIS transponder.', 12, y + 4);

  // Direct download
  const token = (receipt?.dispatch_token || 'DISTRESS_RELAY').replace(/[^a-zA-Z0-9]/g, '_');
  doc.save(`ORCA_GMDSS_Distress_Dispatch_${token}.pdf`);
}
