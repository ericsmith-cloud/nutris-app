'use strict';
// Fees: reading the Fee box (older jobs have extras typed into it, like "700 + 100 ND"), extra-fee lines,
// and the usual fee for an area learned from past jobs.
const db = require('./db');

// The office's standard extra fees, in the order they are offered, and the short forms people used to type.
const STANDARD = ['Next day', 'Same day', 'Weekend', 'After business hours', 'Spanish speaker', 'Additional time', 'Over 2 hours', 'Audio recorder'];
const ALIAS = { nd: 'Next day', 'next day': 'Next day', sd: 'Same day', 'same day': 'Same day', wknd: 'Weekend', weekend: 'Weekend', ss: 'Spanish speaker', 'spanish speaker': 'Spanish speaker',
  'add time': 'Additional time', 'additional time': 'Additional time', 'after biz hours': 'After business hours', 'after business hours': 'After business hours', 'after hours': 'After business hours',
  'over 2 hours': 'Over 2 hours', 'audio recorder': 'Audio recorder' };
const proper = (name) => ALIAS[String(name || '').trim().toLowerCase()] || String(name || '').trim();

const num = (x) => { const n = Number(String(x == null ? '' : x).replace(/[$,\s]/g, '')); return Number.isFinite(n) ? n : 0; };

// "700 + 100 ND" -> base 700, extras [{ name: 'ND', amount: 100 }]. "350 CX after 3 pm, was 700" -> base 350, no extras.
function readFeeText(text) {
  const s = String(text || '').replace(/\([^)]*\)/g, ' ').replace(/[$,]/g, '');
  const first = s.match(/\d+(?:\.\d+)?/);
  if (!first) return { base: 0, extras: [] };
  const extras = [];
  const rest = s.slice(first.index + first[0].length);
  const re = /([+-])\s*(\d+(?:\.\d+)?)\s*([^+]*?)(?=\s*[+]\s*\d|\s+-\s*\d|$)/g;
  let m;
  while ((m = re.exec(rest))) {
    if (m[1] === '-' && /^\s*\d/.test(rest.slice(0, m.index)) === false && /[a-z]/i.test(rest.slice(0, m.index))) continue; // a dash inside words, not a discount
    extras.push({ name: m[3].trim().replace(/^[-:·\s]+/, '') || (m[1] === '-' ? 'Discount' : 'Extra fee'), amount: (m[1] === '-' ? -1 : 1) * Number(m[2]) });
  }
  return { base: Number(first[0]), extras };
}

// Everything owed on a job: the base fee, the extra-fee lines, and the total.
function parts(b) {
  const t = readFeeText(b && b.fee);
  let saved = [];
  try { saved = JSON.parse((b && b.extra_fees) || '[]'); } catch { saved = []; }
  saved = (Array.isArray(saved) ? saved : []).map((x) => ({ name: String(x.name || '').trim() || 'Extra fee', amount: num(x.amount) })).filter((x) => x.amount);
  const extras = [...saved, ...t.extras].map((x) => ({ ...x, name: proper(x.name) })); // ND shows as Next day, ss as Spanish speaker, and so on
  return { base: t.base, extras, total: t.base + extras.reduce((n, x) => n + x.amount, 0) };
}

// Invoice lines used when the office has not typed its own lines on the Invoice tab.
function defaultLines(b) {
  const p = parts(b);
  if (!p.base && !p.extras.length) return [];
  return [
    ...(p.base ? [{ code: 'DME', name: 'Certified nurse observer: defense medical exam', qty: 1, price: p.base }] : []),
    ...p.extras.map((x) => ({ code: 'FEE', name: x.name, qty: 1, price: x.amount })),
  ];
}

// From the job form: up to six "what for / amount" rows.
function fromForm(f) {
  const out = [];
  for (let i = 0; i < 6; i++) {
    const amount = num(f[`extra_amount_${i}`]);
    if (amount) out.push({ name: proper(String(f[`extra_name_${i}`] || '').trim().slice(0, 80)) || 'Extra fee', amount });
  }
  return out;
}

function history() {
  return db.prepare(`SELECT fee, extra_fees, city, state, zip, law_firm FROM bookings WHERE cancelled = 0 AND fee IS NOT NULL AND trim(fee) <> '' AND fee NOT LIKE '%CX%' AND fee NOT LIKE '%cancel%'`).all()
    .map((r) => ({ ...r, base: readFeeText(r.fee).base })).filter((r) => r.base > 0);
}
const low = (s) => String(s || '').trim().toLowerCase();

// The usual base fee for a place, most specific match first.
function suggest({ city, state, zip, firm }) {
  const rows = history();
  const z = String(zip || '').trim().slice(0, 5);
  const tiers = [
    [z.length === 5 && `ZIP code ${z}`, (r) => String(r.zip || '').trim().slice(0, 5) === z, 1],
    [firm && city && `${firm} in ${city}`, (r) => low(r.law_firm) === low(firm) && low(r.city) === low(city), 2],
    [city && `${city}`, (r) => low(r.city) === low(city) && (!state || !r.state || r.state === state), 1],
    [z.length >= 3 && `ZIP codes starting ${z.slice(0, 3)}`, (r) => r.zip && String(r.zip).trim().slice(0, 3) === z.slice(0, 3), 2],
    [state && `${state} overall`, (r) => r.state === state, 3],
  ];
  for (const [label, test, min] of tiers) {
    if (!label) continue;
    const hit = rows.filter(test);
    if (hit.length < min) continue;
    const count = new Map();
    for (const r of hit) count.set(r.base, (count.get(r.base) || 0) + 1);
    const ranked = [...count].sort((a, b) => b[1] - a[1] || b[0] - a[0]);
    return { fee: ranked[0][0], n: ranked[0][1], of: hit.length, basis: label, others: ranked.slice(1, 4).map(([v, n]) => ({ fee: v, n })) };
  }
  return null;
}

// The choices offered in the "what for" box. The office can still type anything else.
function extraNames() { return STANDARD.slice(); }

module.exports = { STANDARD, proper, readFeeText, parts, defaultLines, fromForm, suggest, extraNames, num };
