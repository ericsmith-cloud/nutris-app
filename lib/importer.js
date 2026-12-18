// Paste-in import: rows copied from a spreadsheet (tab-separated) or a CSV file.
const { STATES, STATE_NAMES: NAMES } = require('./util');

const STATE_NAMES = Object.fromEntries(Object.entries(NAMES).map(([k, v]) => [v.toLowerCase(), k]));
STATE_NAMES['washington dc'] = 'DC'; STATE_NAMES['washington, dc'] = 'DC'; STATE_NAMES.canada = 'INTL'; STATE_NAMES.intl = 'INTL';

function toState(v) {
  const s = String(v || '').trim();
  if (!s) return null;
  const up = s.toUpperCase();
  if (STATES.includes(up)) return up;
  return STATE_NAMES[s.toLowerCase()] || null;
}

// Split pasted text into rows of cells. Tabs win if present (spreadsheet copy), else commas.
// Quoted cells may hold commas, tabs and line breaks (Google Sheets and Excel quote multi-line cells).
function parseTable(text) {
  const src = String(text || '').replace(/\r\n?/g, '\n');
  const firstLine = src.split('\n', 1)[0] || '';
  const delim = src.includes('\t') ? '\t' : (firstLine.includes(',') ? ',' : '\t');
  const rows = [];
  let row = [];
  let cur = '';
  let q = false;
  let atStart = true;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) {
      if (ch === '"' && src[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
      continue;
    }
    if (ch === '"' && atStart) { q = true; atStart = false; continue; }
    if (ch === delim) { row.push(cur); cur = ''; atStart = true; continue; }
    if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; atStart = true; continue; }
    cur += ch;
    atStart = false;
  }
  if (cur !== '' || row.length) { row.push(cur); rows.push(row); }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ''));
}

// Each field lists the header words that mean it.
const NURSE_FIELDS = {
  name: ['name', 'nurse', 'nurse name', 'full name'],
  phone: ['phone', 'cell', 'mobile', 'phone number', 'cell phone'],
  state: ['state', 'st'],
  city: ['city', 'home city', 'location'],
  priority: ['priority', 'rank', 'order'],
  weekly_promise: ['promised', 'promised appts', 'promised appts / month', 'promised / month', 'per month', 'monthly', 'appts / month', 'appointments per month', 'promised appts / week', 'promised appointments', 'weekly', 'per week', 'appts / week', 'appointments per week', 'guarantee'],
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
function mapColumns(firstRow, fields, order, keyField = 'name') {
  const map = {};
  firstRow.forEach((h, i) => {
    const n = norm(h);
    for (const [field, words] of Object.entries(fields)) {
      if (map[field] === undefined && words.some((w) => n === norm(w))) { map[field] = i; break; }
    }
  });
  if (map[keyField] !== undefined) return { map, hasHeader: true };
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
    item.problem = !item.name ? 'No name' : !item.state ? (rawState ? `State "${rawState}" not recognized (use a 2-letter state or International)` : 'No state') : '';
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

// ---------- bookings from the office spreadsheet ----------
const BOOKING_FIELDS = {
  dme_date: ['date of exam', 'exam date', 'dme date', 'date'],
  date_received: ['date rec d', 'date received', 'received', 'date recd'],
  law_firm: ['attorney', 'law firm', 'firm'],
  client_name: ['client', 'client name'],
  client_phone: ['client phone', 'client phone #', 'client phone number', 'phone'],
  language: ['foreign language', 'language', 'interpreter'],
  fee: ['how much', 'fee', 'price', 'rate'],
  nurse: ['nurse assigned', 'nurse'],
  requested_by: ['contact', 'requested by', 'paralegal'],
  requested_email: ['email', 'contact email'],
  where: ['where', 'location', 'city'],
  dme_time: ['what time', 'time', 'dme time'],
  doctor: ['doctor', 'dr'],
  notes: ['notes'],
  missing_info: ['missing info', 'missing'],
  cancelled: ['cancelled', 'canceled', 'cx'],
  invoice_approved: ['invoice approved'],
  report_received: ['report audio recived', 'report audio received', 'report & audio received', 'report & audio recived', 'report received'],
  invoice_number: ['invoice', 'invoice #', 'invoice number'],
  folder_sent: ['folder sent', 'folder'],
  marked_complete: ['marked complete', 'complete', 'completed'],
  nurse_paid: ['nurse paid', 'paid'],
};

const STATE_IN_TEXT = /,\s*(AZ|CA|FL|ID|MA|NV|OR|TX|WA)\.?\s*$/i;

// "1102" -> 2026-11-02; "928" -> 2026-09-28; also 11/2, 11/2/2026, 2026-11-02.
function toDate(v, year) {
  const s = String(v || '').trim();
  let m;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) return fmt(+m[1], +m[2], +m[3]);
  if ((m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/.exec(s))) {
    const y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : year;
    return fmt(y, +m[1], +m[2]);
  }
  if ((m = /^(\d{1,2})(\d{2})$/.exec(s))) return fmt(year, +m[1], +m[2]);
  return null;
}
function fmt(y, mo, d) {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

// "9:00 AM", "9:00 AM - 11:30 AM", "14:30" -> "09:00"
function toTime(v) {
  const raw = String(v || '').trim();
  if (/^noon$/i.test(raw)) return '12:00';
  if (/^0?\.\d+$/.test(raw)) { const mins = Math.round(parseFloat(raw) * 1440); return `${String(Math.floor(mins / 60) % 24).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`; }
  const m = /(\d{1,2}):(\d{2})\s*([AP])?\.?M?/i.exec(raw) || /\b(\d{1,2})()\s*([AP])\.?M\b/i.exec(raw);
  if (!m) return null;
  m[2] = m[2] || '00';
  let h = +m[1];
  const ap = (m[3] || '').toUpperCase();
  if (ap === 'P' && h < 12) h += 12;
  if (ap === 'A' && h === 12) h = 0;
  if (h > 23) return null;
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

// Nurse column often carries notes: "Victoria +100", "Courtney for 1500", "Placehold was Jordan".
function toNurse(v) {
  let s = String(v || '').split('\n')[0].trim();
  if (!s || /^a$/i.test(s)) return null;
  if (/^(on\s+)?placehold|^maybe\b|^asked\b|^don.?t fill|^request\b|^tbd\b|^n\/?a$/i.test(s)) return null;
  s = s.replace(/\s+for\s+\$?\d+.*$/i, '').replace(/\s*\+\s*\$?\d+.*$/, '').replace(/\s+by phone.*$/i, '').replace(/\s+was\s+.*$/i, '').trim();
  return s || null;
}

function isX(v) { return /^\s*(x|yes|y|true|1|✓)\s*$/i.test(String(v || '')); }

// Missing-info text -> document statuses.
function docStatuses(missing) {
  const t = String(missing || '').toLowerCase();
  const all = /everything|all paperwork|^all\b|paperwork|amended/.test(t);
  return {
    demand_status: all ? "Don't have it yet" : 'Received',
    response_status: all || /response|stip/.test(t) ? "Don't have it yet" : 'Received',
  };
}

// "Lelia Not Available 10/27-11/6", "Gergana Unavailable 11/02-11/06 (Possible Jury Duty)" -> nurse, start, end, note
function parseAway(text, year) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  const m = /^(.*?)\s+(?:is\s+)?(?:not available|unavailable|out|off)\b\s*(\d{1,2}\/\d{1,2})(?:\/\d{2,4})?\s*(?:-|to|–)\s*(\d{1,2}\/\d{1,2})(?:\/\d{2,4})?\s*(.*)$/i.exec(t);
  if (!m) return { away_nurse: null };
  let start = toDate(m[2], year);
  const end = toDate(m[3], year);
  if (start && end && start > end) start = toDate(m[2], year - 1);
  return { away_nurse: m[1].trim(), away_start: start, away_end: end, away_note: m[4].replace(/^[(\s]+|[)\s]+$/g, '') || null };
}

function readBookings(text, year) {
  const rows = parseTable(text);
  if (!rows.length) return { items: [], hasHeader: false };
  const order = ['dme_date', 'date_received', 'law_firm', 'client_name', 'client_phone', 'language', 'fee', 'nurse', 'requested_by', 'requested_email',
    'where', 'dme_time', 'doctor', 'notes', 'missing_info', 'cancelled', 'invoice_approved', 'report_received', 'invoice_number', 'folder_sent', 'marked_complete', 'nurse_paid'];
  const { map, hasHeader } = mapColumns(rows[0], BOOKING_FIELDS, order, 'client_name');
  const items = (hasHeader ? rows.slice(1) : rows).map((r) => {
    const get = (f) => (map[f] === undefined ? '' : r[map[f]] || '');
    const nurseRaw = get('nurse').trim();
    const client = get('client_name').trim();
    // Rows the office uses to note a nurse is away: "a" in the nurse column, or "Not Available" text.
    if (/^a$/i.test(nurseRaw) || (/not available|unavailable/i.test(client) && !get('law_firm').trim())) {
      const away = parseAway(client || get('requested_by'), year);
      return { availability: true, note: client, dme_date: toDate(get('dme_date'), year), problem: 'Nurse availability note', ...away };
    }
    const where = get('where').trim();
    const sm = STATE_IN_TEXT.exec(where);
    const dme = toDate(get('dme_date'), year);
    let rec = toDate(get('date_received'), year);
    if (rec && dme && rec > dme) rec = toDate(get('date_received'), year - 1);
    const email = get('requested_email').split(/[\s,;]+/).find((e) => EMAIL_RE.test(e)) || null;
    const item = {
      dme_date: dme,
      date_received: rec,
      dme_time: toTime(get('dme_time')),
      law_firm: get('law_firm').trim() || null,
      client_name: client || null,
      client_phone: get('client_phone').replace(/\s+/g, ' ').trim() || null,
      language: get('language').trim() || null,
      fee: get('fee').trim() || null,
      nurse: toNurse(nurseRaw),
      requested_by: get('requested_by').trim() || null,
      requested_email: email,
      city: (sm ? where.replace(STATE_IN_TEXT, '') : where).trim() || null,
      state: sm ? sm[1].toUpperCase() : (where ? 'CA' : null),
      doctor: get('doctor').replace(/\s+/g, ' ').trim() || null,
      notes: get('notes').trim() || null,
      missing_info: get('missing_info').trim() || null,
      cancelled: isX(get('cancelled')) ? 1 : 0,
      invoice_approved: isX(get('invoice_approved')) ? 1 : 0,
      report_received: isX(get('report_received')) ? 1 : 0,
      invoice_number: get('invoice_number').split(/\s+/)[0] || null,
      folder_sent: isX(get('folder_sent')) ? 1 : 0,
      marked_complete: isX(get('marked_complete')) ? 1 : 0,
      nurse_paid: isX(get('nurse_paid')) ? 1 : 0,
      ...docStatuses(get('missing_info')),
    };
    if (/zoom/i.test(where)) { item.city = 'Zoom'; item.state = 'CA'; }
    item.problem = !item.dme_date ? 'No exam date' : !item.client_name ? 'No client name' : !item.state ? 'No location' : '';
    return item;
  });
  const LABELS = { dme_date: 'Date of Exam', date_received: "Date Rec'd", law_firm: 'Attorney', client_name: 'Client', client_phone: 'Client Phone #',
    language: 'Foreign Language', fee: 'How much', nurse: 'Nurse Assigned', requested_by: 'Contact', requested_email: 'Email', where: 'Where',
    dme_time: 'What Time', doctor: 'Doctor', notes: 'Notes', missing_info: 'Missing info', cancelled: 'Cancelled', invoice_approved: 'Invoice Approved',
    report_received: 'Report & Audio Received', invoice_number: 'Invoice', folder_sent: 'Folder Sent', marked_complete: 'Marked Complete', nurse_paid: 'Nurse Paid' };
  const OPTIONAL = ['folder_sent', 'marked_complete', 'nurse_paid'];
  const notFound = hasHeader ? Object.keys(LABELS).filter((k) => map[k] === undefined && !OPTIONAL.includes(k)).map((k) => LABELS[k]) : [];
  return { items, hasHeader, notFound };
}

module.exports = { toDate, toTime, readNurses, readFirms, readBookings, parseTable, parseAway };
