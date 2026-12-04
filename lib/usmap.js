// Dotted map of the United States (built once at start-up) with green "exam" dots that pop up across the country.
// Outline is a simplified lower-48 border; drawn as an Albers equal-area projection like most U.S. maps.

// Simplified outline of the lower 48 states: [latitude, longitude], clockwise from the Pacific Northwest.
const OUTLINE = [
  [48.4, -124.7], [47.9, -124.6], [46.3, -124.0], [44.6, -124.1], [42.8, -124.5], [42.0, -124.2], [40.4, -124.4],
  [38.95, -123.7], [37.8, -122.5], [36.6, -121.9], [35.6, -121.2], [34.45, -120.5], [34.0, -118.5], [33.4, -117.6],
  [32.55, -117.1], [32.7, -114.7], [31.33, -111.07], [31.33, -108.2], [31.78, -108.2], [31.78, -106.5], [30.6, -104.9],
  [29.3, -103.3], [29.0, -102.4], [29.8, -101.4], [28.1, -99.5], [26.4, -99.1], [25.9, -97.4], [26.9, -97.4], [28.0, -97.0],
  [29.3, -94.8], [29.7, -93.8], [29.5, -92.2], [29.1, -90.9], [29.0, -89.4], [30.2, -89.6], [30.4, -88.1], [30.2, -87.0],
  [30.4, -86.3], [29.9, -85.3], [29.7, -84.0], [30.1, -83.7], [29.0, -82.8], [28.0, -82.8], [26.7, -82.2], [25.9, -81.7],
  [25.2, -80.9], [25.3, -80.3], [26.1, -80.1], [27.2, -80.2], [28.5, -80.6], [29.9, -81.3], [30.7, -81.4], [31.9, -80.9],
  [32.8, -79.9], [33.9, -78.0], [34.7, -76.7], [35.2, -75.5], [36.6, -75.9], [38.0, -75.2], [38.8, -75.1], [39.5, -74.3],
  [40.5, -74.0], [40.6, -73.0], [41.0, -72.0], [41.3, -71.8], [41.5, -70.6], [41.7, -70.0], [42.1, -70.1], [42.6, -70.7],
  [43.6, -70.2], [44.3, -68.6], [44.8, -67.0], [45.2, -67.3], [47.1, -67.8], [47.4, -68.9], [46.4, -70.0], [45.0, -71.5],
  [45.0, -74.7], [44.2, -76.2], [43.6, -76.4], [43.3, -79.1], [42.9, -78.9], [42.0, -80.5], [41.7, -82.6], [42.3, -83.1],
  [43.0, -82.4], [44.0, -82.6], [45.3, -83.4], [46.0, -83.6], [46.5, -84.5], [46.9, -84.8], [47.5, -86.5], [48.0, -88.4],
  [48.3, -89.6], [48.6, -93.4], [49.38, -95.15], [49.0, -95.15], [49.0, -104.0], [49.0, -114.0], [49.0, -123.0], [48.4, -123.2],
];

// Places Nutris nurses cover (cities spread across the country), [latitude, longitude].
const SPOTS = [
  [47.6, -122.3], [45.5, -122.7], [44.05, -123.1], [37.8, -122.4], [37.3, -121.9], [38.6, -121.5], [36.7, -119.8], [35.4, -119.0],
  [34.05, -118.25], [33.8, -117.9], [34.1, -117.3], [32.7, -117.15], [33.45, -112.07], [32.2, -110.97], [36.17, -115.14],
  [39.53, -119.8], [40.76, -111.89], [43.6, -116.2], [47.66, -117.4], [46.87, -114.0], [45.78, -108.5], [39.74, -104.99],
  [38.83, -104.82], [35.08, -106.65], [31.76, -106.49], [41.14, -104.82], [44.08, -103.23], [46.88, -96.79], [43.55, -96.73],
  [41.26, -95.94], [39.1, -94.58], [37.69, -97.34], [35.47, -97.52], [36.15, -95.99], [32.78, -96.8], [32.75, -97.33],
  [30.27, -97.74], [29.42, -98.49], [29.76, -95.37], [27.8, -97.4], [44.98, -93.27], [41.59, -93.62], [38.63, -90.2],
  [34.75, -92.29], [30.45, -91.19], [29.95, -90.07], [32.3, -90.18], [41.88, -87.63], [43.04, -87.91], [39.77, -86.16],
  [42.33, -83.05], [42.96, -85.67], [41.5, -81.69], [39.96, -83.0], [39.1, -84.51], [38.25, -85.76], [36.16, -86.78],
  [35.15, -90.05], [33.52, -86.8], [30.69, -88.04], [33.75, -84.39], [32.08, -81.09], [30.33, -81.66], [28.54, -81.38],
  [27.95, -82.46], [26.12, -80.14], [25.76, -80.19], [30.44, -84.28], [35.23, -80.84], [35.78, -78.64], [32.78, -79.93],
  [37.54, -77.44], [36.85, -76.29], [38.9, -77.04], [39.29, -76.61], [39.95, -75.17], [40.44, -79.99], [40.27, -76.88],
  [40.73, -74.17], [40.71, -74.0], [42.65, -73.76], [43.05, -76.15], [42.89, -78.88], [41.76, -72.67], [41.82, -71.41],
  [42.36, -71.06], [43.66, -70.26], [44.48, -73.21], [43.0, -71.46], [38.35, -81.63], [37.27, -79.94], [39.16, -119.77],
  [40.59, -122.39], [46.6, -120.5], [42.5, -114.5], [44.3, -100.35], [47.5, -111.3], [36.75, -108.2], [31.6, -102.0],
];

const P0 = 29.5 * Math.PI / 180, P1 = 45.5 * Math.PI / 180, LAT0 = 37.5 * Math.PI / 180, LON0 = -96 * Math.PI / 180;
const N = (Math.sin(P0) + Math.sin(P1)) / 2;
const C = Math.cos(P0) ** 2 + 2 * N * Math.sin(P0);
const R0 = Math.sqrt(C - 2 * N * Math.sin(LAT0)) / N;
function albers(lat, lon) {
  const f = lat * Math.PI / 180, l = lon * Math.PI / 180;
  const r = Math.sqrt(C - 2 * N * Math.sin(f)) / N;
  const t = N * (l - LON0);
  return [r * Math.sin(t), R0 - r * Math.cos(t)];
}

function inside([x, y], poly) {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

function build() {
  const W = 960, PAD = 20;
  const raw = OUTLINE.map(([a, b]) => albers(a, b));
  const xs = raw.map((p) => p[0]), ys = raw.map((p) => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const k = (W - PAD * 2) / (maxX - minX);
  const H = Math.round((maxY - minY) * k + PAD * 2);
  const tx = ([x, y]) => [PAD + (x - minX) * k, PAD + (maxY - y) * k];
  const poly = raw.map(tx);
  const STEP = 13;
  const base = [];
  for (let y = PAD; y < H; y += STEP) for (let x = PAD; x < W; x += STEP) if (inside([x, y], poly)) base.push(`M${x} ${y}h0`);
  // Green dots appear one after another in a shuffled (but fixed) order so they pop up all over the country.
  let seed = 7;
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  const order = SPOTS.map((s, i) => [rnd(), i]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  const greens = order.map((i, n) => {
    const [x, y] = tx(albers(...SPOTS[i]));
    const d = (0.4 + n * 0.16).toFixed(2);
    const tw = (3 + rnd() * 4).toFixed(1);
    return `<g class="usg" style="--d:${d}s;--tw:${tw}s;--rp:${(5 + rnd() * 7).toFixed(1)}s" transform="translate(${x.toFixed(1)} ${y.toFixed(1)})"><circle class="usshadow" r="4" cy="9"/><circle class="usring" r="4"/><circle class="usring r2" r="4"/><circle class="usdot" r="4.6"/></g>`;
  }).join('');
  const d = base.join('');
  // Layers: two darker copies underneath give the map thickness when tilted; a bright copy shows through a moving mask (light sweep).
  return `<div class="us3d" data-us3d><div class="ustilt"><svg class="usmap" viewBox="0 0 ${W} ${H}" role="img" aria-label="Map of the United States with Nutris exam locations across the country" preserveAspectRatio="xMidYMid meet">
<defs><linearGradient id="usSweepG" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity="1"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
<mask id="usSweepM" maskUnits="userSpaceOnUse" x="0" y="0" width="${W}" height="${H}"><rect class="ussweep" x="-260" y="0" width="260" height="${H}" fill="url(#usSweepG)"/></mask></defs>
<path class="usdepth d3" transform="translate(0 14)" d="${d}"/><path class="usdepth d2" transform="translate(0 9)" d="${d}"/><path class="usdepth d1" transform="translate(0 4.5)" d="${d}"/>
<path class="usbase" d="${d}"/><path class="usglow" mask="url(#usSweepM)" d="${d}"/>${greens}</svg></div><div class="usfloor"></div></div>`;
}

const SVG = build();
module.exports = { usMapSvg: () => SVG, spotCount: SPOTS.length };
