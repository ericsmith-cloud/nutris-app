'use strict';
// Smart address box. Two sources:
//  1. Addresses already used on our own jobs (office only: these are other clients' exam locations).
//  2. Google's address search, when GOOGLE_MAPS_KEY is set on Render (the key stays on the server).
const db = require('./db');

const GOOGLE = process.env.GOOGLE_PLACES_BASE || 'https://places.googleapis.com';
const key = () => process.env.GOOGLE_MAPS_KEY || '';
const googleOn = () => !!key();
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

db.exec(`CREATE TABLE IF NOT EXISTS addresses (id INTEGER PRIMARY KEY AUTOINCREMENT, address TEXT NOT NULL, city TEXT NOT NULL DEFAULT '', state TEXT, zip TEXT, uses INTEGER NOT NULL DEFAULT 1,
  UNIQUE(address COLLATE NOCASE, city COLLATE NOCASE))`);

// Remember every exam address ever used on a job, forever.
function learn() {
  try {
    db.exec(`INSERT INTO addresses (address, city, state, zip, uses)
      SELECT trim(address), trim(COALESCE(city, '')), MAX(state), MAX(NULLIF(trim(COALESCE(zip, '')), '')), COUNT(*) FROM bookings
      WHERE address IS NOT NULL AND length(trim(address)) > 5 GROUP BY lower(trim(address)), lower(trim(COALESCE(city, '')))
      ON CONFLICT(address, city) DO UPDATE SET uses = excluded.uses, state = COALESCE(excluded.state, addresses.state), zip = COALESCE(excluded.zip, addresses.zip)`);
  } catch (e) { console.error('Address list:', e.message); }
}

function past(q, limit = 6) {
  learn();
  const words = norm(q).split(' ').filter(Boolean);
  if (!words.length) return [];
  return db.prepare("SELECT address, city, state, zip, uses FROM addresses ORDER BY (state = 'CA') DESC, uses DESC, address").all()
    .filter((r) => { const hay = norm(`${r.address} ${r.city} ${r.state || ''} ${r.zip || ''}`); return words.every((w) => hay.includes(w)); })
    .slice(0, limit)
    .map((r) => ({ src: 'past', main: r.address, sub: [r.city, [r.state, r.zip].filter(Boolean).join(' ')].filter(Boolean).join(', '), address: r.address, city: r.city, state: r.state || '', zip: r.zip || '', uses: r.uses }));
}

async function google(q, session) {
  if (!googleOn() || norm(q).length < 4) return [];
  const ask = (bias) => fetch(`${GOOGLE}/v1/places:autocomplete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key(), 'X-Goog-FieldMask': 'suggestions.placePrediction.placeId,suggestions.placePrediction.structuredFormat' },
    // Lean toward California (most exams are there); other states still show when they match better.
    body: JSON.stringify({ input: String(q).slice(0, 200), includedRegionCodes: ['us'],
      ...(bias ? { locationBias: { rectangle: { low: { latitude: 32.5, longitude: -124.5 }, high: { latitude: 42.0, longitude: -114.1 } } } } : {}),
      ...(session ? { sessionToken: session } : {}) }),
    signal: AbortSignal.timeout(4000),
  });
  let r = await ask(true);
  if (r.status === 400) r = await ask(false); // if Google ever refuses the California lean, search without it
  if (!r.ok) throw new Error(`Google answered ${r.status}`);
  const j = await r.json();
  return (j.suggestions || []).map((s) => s.placePrediction).filter((p) => p && p.placeId).slice(0, 5).map((p) => ({
    src: 'google', id: p.placeId,
    main: (p.structuredFormat && p.structuredFormat.mainText && p.structuredFormat.mainText.text) || '',
    sub: ((p.structuredFormat && p.structuredFormat.secondaryText && p.structuredFormat.secondaryText.text) || '').replace(/, USA$/, ''),
  })).filter((x) => x.main);
}

// Turn one Google pick into street, city, state and ZIP.
async function place(id, session) {
  if (!googleOn() || !/^[A-Za-z0-9_-]{10,300}$/.test(String(id || ''))) return null;
  const r = await fetch(`${GOOGLE}/v1/places/${id}${session ? `?sessionToken=${encodeURIComponent(session)}` : ''}`, {
    headers: { 'X-Goog-Api-Key': key(), 'X-Goog-FieldMask': 'addressComponents,formattedAddress' }, signal: AbortSignal.timeout(4000),
  });
  if (!r.ok) throw new Error(`Google answered ${r.status}`);
  const j = await r.json();
  const part = (type, short) => { const c = (j.addressComponents || []).find((x) => (x.types || []).includes(type)); return c ? (short ? c.shortText : c.longText) || '' : ''; };
  const street = [part('street_number'), part('route', true) || part('route')].filter(Boolean).join(' '); // short form, as shown in the list: 4241 E Calle Tuberia
  const unit = part('subpremise');
  return {
    address: [street || String(j.formattedAddress || '').split(',')[0], unit && (/^(ste|suite|unit|apt|#)/i.test(unit) ? unit : `Ste ${unit}`)].filter(Boolean).join(', '),
    city: part('locality') || part('sublocality') || part('postal_town') || part('administrative_area_level_3'),
    state: part('administrative_area_level_1', true), zip: part('postal_code'), full: j.formattedAddress || '',
  };
}

// Where a place is on the map (latitude, longitude), for working out which nurse is closest. Asked once per place, then remembered.
db.exec(`CREATE TABLE IF NOT EXISTS geo (q TEXT PRIMARY KEY, lat REAL, lng REAL, at TEXT NOT NULL DEFAULT (datetime('now')))`);
const geoKey = (q) => norm(q);
function geoCached(q) {
  const k = geoKey(q); if (!k) return null;
  const r = db.prepare('SELECT lat, lng FROM geo WHERE q = ?').get(k);
  return r ? (r.lat == null ? { miss: true } : { lat: r.lat, lng: r.lng }) : null;
}
async function geocode(q) {
  const k = geoKey(q); if (!k) return null;
  const hit = geoCached(q);
  if (hit) return hit.miss ? null : hit;
  if (!googleOn()) return null;
  try {
    const list = await google(/^[0-9]{5}$/.test(k) ? `${k} USA` : q);
    if (!list.length) { db.prepare('INSERT OR REPLACE INTO geo (q, lat, lng) VALUES (?, NULL, NULL)').run(k); return null; }
    const r = await fetch(`${GOOGLE}/v1/places/${list[0].id}`, { headers: { 'X-Goog-Api-Key': key(), 'X-Goog-FieldMask': 'location' }, signal: AbortSignal.timeout(4000) });
    if (!r.ok) throw new Error(`Google answered ${r.status}`);
    const j = await r.json();
    if (!j.location || typeof j.location.latitude !== 'number') { db.prepare('INSERT OR REPLACE INTO geo (q, lat, lng) VALUES (?, NULL, NULL)').run(k); return null; }
    db.prepare('INSERT OR REPLACE INTO geo (q, lat, lng) VALUES (?, ?, ?)').run(k, j.location.latitude, j.location.longitude);
    return { lat: j.location.latitude, lng: j.location.longitude };
  } catch (e) { console.error('Map look-up:', e.message); return null; }
}

module.exports = { googleOn, learn, past, google, place, geocode, geoCached };
