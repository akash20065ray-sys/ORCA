// Shared coastal catalog separating Commercial Seaports (transport) from
// Fish Landing Centres / Fishing Harbours (where fishermen sail out for fishing).
// Coordinates match backend/utils/geo.py COASTAL_PORT_REGISTRY keys.

export const FISHING_HARBOURS = [
  // Gujarat
  { id: 'jakhau', name: 'Jakhau Fishing Harbour', state: 'Gujarat', lat: 23.2300, lon: 68.7167, category: 'Fishing Harbour' },
  { id: 'okha', name: 'Okha Fishing Jetty', state: 'Gujarat', lat: 22.4667, lon: 69.0667, category: 'Fishing Harbour' },
  { id: 'porbandar', name: 'Porbandar Fishing Harbour', state: 'Gujarat', lat: 21.6417, lon: 69.6293, category: 'Fishing Harbour' },
  { id: 'mangrol', name: 'Mangrol Fishing Harbour', state: 'Gujarat', lat: 21.1167, lon: 70.1167, category: 'Fishing Harbour' },
  { id: 'veraval', name: 'Veraval Fishing Harbour', state: 'Gujarat', lat: 20.9000, lon: 70.3667, category: 'Fishing Harbour' },

  // Maharashtra
  { id: 'versova', name: 'Versova Fishing Village (Mumbai)', state: 'Maharashtra', lat: 19.1360, lon: 72.8110, category: 'Fishing Harbour' },
  { id: 'mumbai', name: 'Sassoon Dock Fishing Harbour (Mumbai)', state: 'Maharashtra', lat: 18.9142, lon: 72.8278, category: 'Fishing Harbour' },
  { id: 'alibaug', name: 'Alibaug Fishing Jetty', state: 'Maharashtra', lat: 18.6414, lon: 72.8722, category: 'Fishing Harbour' },
  { id: 'harnai', name: 'Harnai Fish Landing Centre', state: 'Maharashtra', lat: 17.8100, lon: 73.0950, category: 'Fishing Harbour' },
  { id: 'ratnagiri', name: 'Ratnagiri (Mirkarwada Harbour)', state: 'Maharashtra', lat: 16.9902, lon: 73.2847, category: 'Fishing Harbour' },
  { id: 'malvan', name: 'Malvan Fishing Coast', state: 'Maharashtra', lat: 16.0600, lon: 73.4700, category: 'Fishing Harbour' },

  // Goa & Karnataka
  { id: 'panaji', name: 'Malim Fishing Jetty (Panaji)', state: 'Goa', lat: 15.4909, lon: 73.8278, category: 'Fishing Harbour' },
  { id: 'cutbona', name: 'Cutbona Fishing Jetty', state: 'Goa', lat: 15.1667, lon: 73.9500, category: 'Fishing Harbour' },
  { id: 'karwar', name: 'Karwar Fishing Harbour', state: 'Karnataka', lat: 14.8080, lon: 74.1300, category: 'Fishing Harbour' },
  { id: 'tadadi', name: 'Tadadi Fishing Harbour', state: 'Karnataka', lat: 14.5200, lon: 74.3700, category: 'Fishing Harbour' },
  { id: 'malpe', name: 'Malpe Fishing Harbour (Udupi)', state: 'Karnataka', lat: 13.3500, lon: 74.7000, category: 'Fishing Harbour' },
  { id: 'mangalore', name: 'Mangalore Bunder Fishing Harbour', state: 'Karnataka', lat: 12.8560, lon: 74.8320, category: 'Fishing Harbour' },

  // Kerala
  { id: 'kannur', name: 'Azheekkal Harbour (Kannur)', state: 'Kerala', lat: 11.9500, lon: 75.3167, category: 'Fishing Harbour' },
  { id: 'beypore', name: 'Beypore Fishing Harbour (Kozhikode)', state: 'Kerala', lat: 11.1633, lon: 75.8078, category: 'Fishing Harbour' },
  { id: 'ponnani', name: 'Ponnani Fishing Harbour', state: 'Kerala', lat: 10.7760, lon: 75.9250, category: 'Fishing Harbour' },
  { id: 'munambam', name: 'Munambam Fishing Harbour', state: 'Kerala', lat: 10.1833, lon: 76.1667, category: 'Fishing Harbour' },
  { id: 'kochi', name: 'Thoppumpady Cochin Fisheries Harbour', state: 'Kerala', lat: 9.9390, lon: 76.2560, category: 'Fishing Harbour' },
  { id: 'alappuzha', name: 'Alappuzha Coastal Landing', state: 'Kerala', lat: 9.4981, lon: 76.3264, category: 'Fishing Harbour' },
  { id: 'neendakara', name: 'Neendakara Fishing Harbour (Kollam)', state: 'Kerala', lat: 8.9333, lon: 76.5333, category: 'Fishing Harbour' },
  { id: 'vizhinjam', name: 'Vizhinjam Fishing Harbour', state: 'Kerala', lat: 8.3767, lon: 76.9933, category: 'Fishing Harbour' },

  // Tamil Nadu & Puducherry
  { id: 'kanyakumari', name: 'Chinnamuttom Harbour (Kanyakumari)', state: 'Tamil Nadu', lat: 8.0883, lon: 77.5385, category: 'Fishing Harbour' },
  { id: 'tuticorin', name: 'Tuticorin Fishing Harbour', state: 'Tamil Nadu', lat: 8.7642, lon: 78.1348, category: 'Fishing Harbour' },
  { id: 'rameshwaram', name: 'Rameswaram & Pamban FLC', state: 'Tamil Nadu', lat: 9.2876, lon: 79.3129, category: 'Fishing Harbour' },
  { id: 'nagapattinam', name: 'Nagapattinam Fishing Harbour', state: 'Tamil Nadu', lat: 10.7656, lon: 79.8424, category: 'Fishing Harbour' },
  { id: 'karaikal', name: 'Karaikal Fishing Harbour', state: 'Puducherry', lat: 10.8350, lon: 79.8550, category: 'Fishing Harbour' },
  { id: 'cuddalore', name: 'Cuddalore Fishing Harbour', state: 'Tamil Nadu', lat: 11.7480, lon: 79.7714, category: 'Fishing Harbour' },
  { id: 'puducherry', name: 'Puducherry Fishing Harbour', state: 'Puducherry', lat: 11.9139, lon: 79.8145, category: 'Fishing Harbour' },
  { id: 'chennai', name: 'Kasimedu Fishing Harbour (Chennai)', state: 'Tamil Nadu', lat: 13.1189, lon: 80.2978, category: 'Fishing Harbour' },

  // Andhra Pradesh, Odisha & West Bengal
  { id: 'krishnapatnam', name: 'Krishnapatnam Coast FLC', state: 'Andhra Pradesh', lat: 14.2500, lon: 80.1167, category: 'Fishing Harbour' },
  { id: 'machilipatnam', name: 'Machilipatnam Gilakaladindi FLC', state: 'Andhra Pradesh', lat: 16.1875, lon: 81.1389, category: 'Fishing Harbour' },
  { id: 'kakinada', name: 'Kakinada Fishing Harbour', state: 'Andhra Pradesh', lat: 16.9891, lon: 82.2858, category: 'Fishing Harbour' },
  { id: 'visakhapatnam', name: 'Visakhapatnam Fishing Harbour', state: 'Andhra Pradesh', lat: 17.6868, lon: 83.2185, category: 'Fishing Harbour' },
  { id: 'gopalpur', name: 'Gopalpur Fish Landing Centre', state: 'Odisha', lat: 19.3000, lon: 84.9700, category: 'Fishing Harbour' },
  { id: 'puri', name: 'Puri Pentakota Beach FLC', state: 'Odisha', lat: 19.8135, lon: 85.8312, category: 'Fishing Harbour' },
  { id: 'paradip', name: 'Paradip Fishing Harbour', state: 'Odisha', lat: 20.2644, lon: 86.6698, category: 'Fishing Harbour' },
  { id: 'dhamra', name: 'Dhamra Coast FLC', state: 'Odisha', lat: 20.8250, lon: 86.9700, category: 'Fishing Harbour' },
  { id: 'petuaghat', name: 'Petuaghat Fishing Harbour (Digha)', state: 'West Bengal', lat: 21.7890, lon: 87.8780, category: 'Fishing Harbour' },
  { id: 'kakdwip', name: 'Kakdwip Fish Landing Centre', state: 'West Bengal', lat: 21.8760, lon: 88.1850, category: 'Fishing Harbour' },

  // Islands (Lakshadweep & Andaman)
  { id: 'kavaratti', name: 'Kavaratti Island Jetty', state: 'Lakshadweep', lat: 10.5667, lon: 72.6417, category: 'Fishing Harbour' },
  { id: 'agatti', name: 'Agatti Island Jetty', state: 'Lakshadweep', lat: 10.8533, lon: 72.1931, category: 'Fishing Harbour' },
  { id: 'minicoy', name: 'Minicoy Island Jetty', state: 'Lakshadweep', lat: 8.2833, lon: 73.0500, category: 'Fishing Harbour' },
  { id: 'junglighat', name: 'Junglighat Fishing Harbour (Port Blair)', state: 'Andaman & Nicobar', lat: 11.6620, lon: 92.7270, category: 'Fishing Harbour' },
];

export const COMMERCIAL_PORTS = [
  // Major Indian Transport / Cargo Seaports & International Shipping Hubs
  { id: 'kandla', name: 'Deendayal Port (Kandla)', state: 'Gujarat', lat: 23.0033, lon: 70.2189, category: 'Commercial Port' },
  { id: 'mundra', name: 'Mundra Port', state: 'Gujarat', lat: 22.7400, lon: 69.7000, category: 'Commercial Port' },
  { id: 'nhava sheva', name: 'Jawaharlal Nehru Port (JNPT)', state: 'Maharashtra', lat: 18.9500, lon: 72.9500, category: 'Commercial Port' },
  { id: 'mumbai_port', name: 'Mumbai Harbour (MbPT)', state: 'Maharashtra', lat: 18.9438, lon: 72.8389, category: 'Commercial Port' },
  { id: 'goa', name: 'Mormugao Port (Goa)', state: 'Goa', lat: 15.4187, lon: 73.8010, category: 'Commercial Port' },
  { id: 'new_mangalore', name: 'New Mangalore Port', state: 'Karnataka', lat: 12.9230, lon: 74.8190, category: 'Commercial Port' },
  { id: 'kochi_port', name: 'Cochin Port & ICTT', state: 'Kerala', lat: 9.9656, lon: 76.2425, category: 'Commercial Port' },
  { id: 'vizhinjam_port', name: 'Vizhinjam International Seaport', state: 'Kerala', lat: 8.3740, lon: 77.0010, category: 'Commercial Port' },
  { id: 'voc_tuticorin', name: 'V.O. Chidambaranar Port (Tuticorin)', state: 'Tamil Nadu', lat: 8.7642, lon: 78.1348, category: 'Commercial Port' },
  { id: 'chennai_port', name: 'Chennai Port', state: 'Tamil Nadu', lat: 13.0827, lon: 80.2707, category: 'Commercial Port' },
  { id: 'ennore', name: 'Kamarajar Port (Ennore)', state: 'Tamil Nadu', lat: 13.2500, lon: 80.3333, category: 'Commercial Port' },
  { id: 'vizag', name: 'Visakhapatnam Port (Vizag)', state: 'Andhra Pradesh', lat: 17.6868, lon: 83.2185, category: 'Commercial Port' },
  { id: 'paradip_port', name: 'Paradip Major Port', state: 'Odisha', lat: 20.2644, lon: 86.6698, category: 'Commercial Port' },
  { id: 'haldia', name: 'Haldia Dock Complex', state: 'West Bengal', lat: 22.0253, lon: 88.0583, category: 'Commercial Port' },
  { id: 'kolkata', name: 'Kolkata / Syama Prasad Mookerjee Port', state: 'West Bengal', lat: 22.5726, lon: 88.3639, category: 'Commercial Port' },
  { id: 'port blair', name: 'Port Blair Harbour (Andaman)', state: 'Andaman & Nicobar', lat: 11.6234, lon: 92.7265, category: 'Commercial Port' },
  { id: 'colombo', name: 'Port of Colombo (Sri Lanka)', state: 'International', lat: 6.9497, lon: 79.8433, category: 'Commercial Port' },
  { id: 'male', name: 'Malé Commercial Harbour (Maldives)', state: 'International', lat: 4.1755, lon: 73.5093, category: 'Commercial Port' },
];

// Combined coastal catalog (Commercial Seaports first for shipping, plus Fishing Harbours)
export const ALL_COASTAL_HUBS = [
  ...COMMERCIAL_PORTS,
  ...FISHING_HARBOURS,
];

// Weather & Safety hubs: all 58 Indian fishing harbours & commercial coastal ports
const ADDITIONAL_INDIAN_PORTS = [
  { id: 'digha', name: 'Digha Coastal Station', state: 'West Bengal', lat: 21.6266, lon: 87.5074, category: 'Coastal Station' },
  { id: 'gahirmatha', name: 'Gahirmatha Marine Sector', state: 'Odisha', lat: 20.7167, lon: 87.0500, category: 'Coastal Station' },
];

export const WEATHER_AND_SAFETY_HUBS = [
  ...FISHING_HARBOURS,
  ...COMMERCIAL_PORTS.filter((p) =>
    ['kandla', 'mundra', 'nhava sheva', 'goa', 'ennore', 'haldia', 'kolkata', 'port blair', 'vizhinjam_port'].includes(p.id)
  ),
  ...ADDITIONAL_INDIAN_PORTS,
].filter((item, idx, arr) => arr.findIndex((x) => x.id === item.id) === idx);

export function groupByState(items) {
  const groups = new Map();
  items.forEach((item) => {
    const st = item.state || 'Other';
    if (!groups.has(st)) groups.set(st, []);
    groups.get(st).push(item);
  });
  return Array.from(groups.entries());
}
