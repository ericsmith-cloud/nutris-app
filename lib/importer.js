// Paste-in import: rows copied from a spreadsheet (tab-separated) or a CSV file.
const { STATES } = require('./util');

const STATE_NAMES = {
  arizona: 'AZ', california: 'CA', florida: 'FL', idaho: 'ID', massachusetts: 'MA',
  nevada: 'NV', oregon: 'OR', texas: 'TX', washington: 'WA',
};

function toState(v) {
  const s = String(v || '').trim();
  if (!s) return null;
  const up = s.toUpperCase();
  if (STATES.includes(up)) return up;
  return STATE_NAMES[s.toLowerCase()] || null;
}

// Split pasted text into rows of cells. Tabs win if present (spreadsheet copy), else CSV with quotes.
function parseTable(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n').filter((l) => l.trim() !== '');
  if (!lines.length) return [];
  const tabbed = lines.some((l) => l.includes('\t'));
  return lines.map((line) => (tabbed ? line.split('\t') : splitCsv(line)).map((c) => c.trim()));
}

function splitCsv(line) {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

// Each field lists the header words that mean it.
const NURSE_FIELDS = {
  name: ['name', 'nurse', 'nurse name', 'full name'],
  phone: ['phone', 'cell', 'mobile', 'phone number', 'cell phone'],
  state: ['state', 'st'],
  city: ['city', 'home city', 'location'],
  priority: ['priority', 'rank', 'order'],
  weekly_promise: ['promised', 'promised appts', 'promised appts / week', 'promised appointments', 'weekly', 'per week', 'appts / week', 'appointments per week', 'guarantee'],
  radius_miles: ['radius', 'max radius', 'max radius (mi)', 'miles', 'travel', 'max travel'],
  notes: ['notes', 'note', 'comments'],
};
const NURSE_ORDER = ['name', 'phone', 'state', 'city', 'priority', 'weekly_promise', 'radius_miles', 'notes'];

const FIRM_FIELDS = {
  name: ['firm', 'law firm', 'firm name', 'name', 'company'],
  contact_name: ['contact', 'main contact', 'contact name', 'paralegal', 'attorney'],
  email: ['email', 'e-mail', 'email address'],
  phone: ['phone', 'phone number', 'cell', 'mobile'],
};
const FIRM_ORDER = ['name', 'contact_name', 'email', 'phone'];

function norm(h) { return String(h || '').toLowerCase().replace(/[^a-z0-9/ ]/g, ' ').replace(/\s+/g, ' ').trim(); }

// Work out which column holds which field. Returns { map, hasHeader }.
function mapColumns(firstRow, fields, order) {
  const map = {};
  firstRow.forEach((h, i) => {
    const n = norm(h);
    for (const [field, words] of Object.entries(fields)) {
      if (map[field] === undefined && words.some((w) => n === norm(w))) { map[field] = i; break; }
    }
  });
  if (map.name !== undefined) return { map, hasHeader: true };
  const fallback = {};
  order.forEach((f, i) => { fallback[f] = i; });
  return { map: fallback, hasHeader: false };
}

function intOr(v, d) {
  const n = parseInt(String(v || '').replace(/[^\d-]/g, ''), 10);
  return Number.isNaN(n) ? d : n;
}

const EMAIL_RE = /^[^\s@<>"'?&]+@[^\s@<>"'?&]+\.[^\s@<>"'?&]+$/;

function readNurses(text) {
  const rows = parseTable(text);
  if (!rows.length) return { items: [], hasHeader: false };
  const { map, hasHeader } = mapColumns(rows[0], NURSE_FIELDS, NURSE_ORDER);
  const items = (hasHeader ? rows.slice(1) : rows).map((r) => {
    const get = (f) => (map[f] === undefined ? '' : r[map[f]] || '');
    const rawState = get('state');
    const item = {
      name: get('name').trim(),
      phone: get('phone').trim() || null,
      state: toState(rawState),
      city: get('city').trim() || null,
      priority: intOr(get('priority'), 99),
      weekly_promise: intOr(get('weekly_promise'), 0),
      radius_miles: intOr(get('radius_miles'), null),
      notes: get('notes').trim() || null,
      active: 1,
    };
    item.problem = !item.name ? 'No name' : !item.state ? (rawState ? `State "${rawState}" not one of ${STATES.join(', ')}` : 'No state') : '';
    return item;
  });
  return { items, hasHeader };
}

function readFirms(text) {
  const rows = parseTable(text);
  if (!rows.length) return { items: [], hasHeader: false };
  const { map, hasHeader } = mapColumns(rows[0], FIRM_FIELDS, FIRM_ORDER);
  const items = (hasHeader ? rows.slice(1) : rows).map((r) => {
    const get = (f) => (map[f] === undefined ? '' : r[map[f]] || '');
    const email = get('email').trim();
    const item = {
      name: get('name').trim(),
      contact_name: get('contact_name').trim() || null,
      email: EMAIL_RE.test(email) ? email : null,
      phone: get('phone').trim() || null,
    };
    item.problem = !item.name ? 'No firm name' : (email && !item.email ? `Email "${email}" looks wrong, it will be left blank` : '');
    item.warnOnly = !!item.name;
    return item;
  });
  return { items, hasHeader };
}

module.exports = { readNurses, readFirms };
