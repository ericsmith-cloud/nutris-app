// Small helpers: HTML escaping, dates, forms.
// Times are shown in each viewer's own time zone. The browser reports it in a small cookie; the server uses it for that
// one request. With no cookie (and for background work such as automatic messages) the business time zone applies.
const { AsyncLocalStorage } = require('node:async_hooks');
const DEFAULT_TZ = process.env.APP_TZ || 'America/Los_Angeles';
const tzStore = new AsyncLocalStorage();
const tzChecked = new Map();
function validTz(tz) {
  if (typeof tz !== 'string' || tz.length > 64 || !/^[A-Za-z0-9_+\-\/]+$/.test(tz)) return false;
  if (!tzChecked.has(tz)) { let ok = true; try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); } catch (e) { ok = false; } if (tzChecked.size < 600) tzChecked.set(tz, ok); else return ok; }
  return tzChecked.get(tz);
}
const currentTZ = () => { const s = tzStore.getStore(); return (s && s.tz) || DEFAULT_TZ; };
const withTZ = (tz, fn) => tzStore.run({ tz: validTz(tz) ? tz : DEFAULT_TZ }, fn);
const TZ = DEFAULT_TZ;

// All 50 states, DC, and International (INTL) for exams outside the U.S.
const STATE_NAMES = { AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming', INTL: 'International' };
const STATES = Object.keys(STATE_NAMES);
const DOC_STATUSES = ['Received', "Don't have it", "Don't have it yet", "Won't have it"];
const MISSING = ["Don't have it", "Don't have it yet"];

function esc(v) {
  if (v === null || v === undefined) return '';
  return String(v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Today's date (YYYY-MM-DD) where the viewer is (or in the business time zone for background work).
function today() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: currentTZ(), year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function addDays(ymd, n) {
  const d = new Date(ymd + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function daysBetween(a, b) {
  return Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000);
}

// Monday-to-Sunday week containing ymd.
function weekRange(ymd) {
  const d = new Date(ymd + 'T00:00:00Z');
  const dow = (d.getUTCDay() + 6) % 7; // Monday = 0
  const start = addDays(ymd, -dow);
  return [start, addDays(start, 6)];
}

function prettyDate(ymd) {
  if (!ymd) return '';
  const d = new Date(ymd + 'T12:00:00Z');
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

function prettyTime(hm) {
  if (!hm) return '';
  const [h, m] = hm.split(':').map(Number);
  if (Number.isNaN(h)) return hm;
  const ap = h >= 12 ? 'PM' : 'AM';
  return `${((h + 11) % 12) + 1}:${String(m || 0).padStart(2, '0')} ${ap}`;
}

function digits(phone) {
  return String(phone || '').replace(/[^\d+]/g, '');
}

function readBody(req, limit = 1e6) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > limit) { reject(new Error('Body too large')); req.destroy(); }
    });
    req.on('end', () => resolve(Object.fromEntries(new URLSearchParams(data))));
    req.on('error', reject);
  });
}

function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}

// "2026-12-01 18:05:00" (stored in UTC) -> "Dec 1, 11:05 AM" in the business time zone.
function prettyStamp(utc) {
  if (!utc) return '';
  const d = new Date(utc.replace(' ', 'T') + 'Z');
  return d.toLocaleString('en-US', { timeZone: currentTZ(), month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

module.exports = { withTZ, currentTZ, prettyStamp, TZ, STATES, STATE_NAMES, DOC_STATUSES, MISSING, esc, today, addDays, daysBetween, weekRange, prettyDate, prettyTime, digits, readBody, parseCookies };
