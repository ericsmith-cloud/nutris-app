// Front-page 3D map of the United States: real state shapes (see usmap-data.js), a dot grid on top,
// glowing coastline and state lines, an extruded slab underneath, a light sweep, and green spots that pop up.
const D = require('./usmap-data');

function build() {
  // Dot grid from the run-length rows.
  const dots = [];
  D.rows.split(';').forEach((row, r) => {
    if (!row) return;
    const y = D.Y0 + r * D.S;
    row.split(',').forEach((run) => {
      const [a, b] = run.split('-').map((n) => parseInt(n, 36));
      for (let c = a; c <= b; c++) dots.push(`M${D.X0 + c * D.S} ${y}h0`);
    });
  });
  const grid = dots.join('');

  // Green spots appear one after another in a shuffled (but fixed) order, so they pop up all over the country.
  let seed = 11;
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  const spots = D.spots.split(' ').map((p) => p.split(',').map(Number));
  const order = spots.map((s, i) => [rnd(), i]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  const greens = order.map((i, n) => {
    const [x, y] = spots[i];
    const style = `--d:${(0.5 + n * 0.13).toFixed(2)}s;--tw:${(3 + rnd() * 4).toFixed(1)}s;--rp:${(5 + rnd() * 7).toFixed(1)}s`;
    return `<g class="usg" style="${style}" transform="translate(${x} ${y})"><ellipse class="usshadow" rx="4" ry="2" cy="2"/><line class="usbeam" y1="0" y2="-26"/><circle class="usring" r="3.6"/><circle class="usring r2" r="3.6"/><circle class="usdot" r="3.6"/></g>`;
  }).join('');

  const slab = [12, 9, 6, 3].map((dy, i) => `<use href="#usN" class="usslab s${i}" transform="translate(0 ${dy})"/>`).join('');
  return `<div class="us3d" data-us3d><div class="ustilt"><svg class="usmap" viewBox="-66 0 1032 625" role="img" aria-label="Map of the United States, including Alaska and Hawaii, with Nutris exam locations across the country" preserveAspectRatio="xMidYMid meet">
<defs>
  <linearGradient id="usSweepG" x1="0" x2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
  <mask id="usSweepM" maskUnits="userSpaceOnUse" x="-66" y="0" width="1032" height="625"><rect class="ussweep" x="-330" y="0" width="240" height="625" fill="url(#usSweepG)"/></mask>
  <path id="usN" d="${D.nation}"/><path id="usG" d="${grid}"/><path id="usM" d="${D.mesh}"/>
  <radialGradient id="usLand" cx="50%" cy="40%" r="70%"><stop offset="0" stop-color="#0A3A55"/><stop offset="1" stop-color="#061C2A"/></radialGradient>
</defs>
${slab}
<use href="#usN" class="usland"/>
<use href="#usG" class="usgrid"/>
<use href="#usM" class="usstates"/>
<use href="#usN" class="uscoast"/>
<g mask="url(#usSweepM)"><use href="#usG" class="usgrid hi"/><use href="#usM" class="usstates hi"/><use href="#usN" class="uscoast hi"/></g>
${greens}</svg></div><div class="usfloor"></div></div>`;
}

const SVG = build();
module.exports = { usMapSvg: () => SVG, spotCount: D.spots.split(' ').length };
