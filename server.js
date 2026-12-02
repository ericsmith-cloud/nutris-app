// Nutris app: bookings, nurse roster, dispatch order, today list.
// No packages: Node's built-in http server and SQLite.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const db = require('./lib/db');
const V = require('./lib/views');
const { STATES, DOC_STATUSES, MISSING, today, addDays, weekRange, readBody, parseCookies } = require('./lib/util');
const { readRaw, parseMultipart } = require('./lib/multipart');
const { readNurses, readFirms, readBookings } = require('./lib/importer');

const MB = 1024 * 1024;
const FIRM_FILE_MAX = 15 * MB;      // per file on the public form
const STAFF_FILE_MAX = 150 * MB;    // per file when staff upload (audio recordings)
const ALLOWED_EXT = new Set(['pdf', 'doc', 'docx', 'txt', 'rtf', 'jpg', 'jpeg', 'png', 'heic', 'tif', 'tiff', 'mp3', 'm4a', 'wav', 'aac', 'ogg', 'wma', 'amr', 'mp4', 'mov']);
const DOC_KINDS = ['demand', 'response', 'summary', 'audio', 'other'];
const EMAIL_RE = /^[^\s@<>"'?&]+@[^\s@<>"'?&]+\.[^\s@<>"'?&]+$/;

function fileExt(name) { return (path.extname(name || '').slice(1) || '').toLowerCase(); }

// Save an uploaded file to the data disk under a random name. Returns null if the type or size is not allowed.
function saveDoc(bookingId, kind, file, max, by) {
  if (!file || !file.data.length || file.data.length > max || !ALLOWED_EXT.has(fileExt(file.filename))) return null;
  const clean = path.basename(file.filename).replace(/[^\w.\- ()]/g, '_').slice(-120);
  const stored = `${crypto.randomBytes(12).toString('hex')}.${fileExt(file.filename)}`;
  fs.writeFileSync(path.join(db.DOCS_DIR, stored), file.data);
  db.prepare('INSERT INTO documents (booking_id, kind, filename, stored, size, uploaded_by) VALUES (?, ?, ?, ?, ?, ?)').run(bookingId, kind, clean, stored, file.data.length, by);
  return clean;
}

// Simple limit on public form submissions per address.
const hits = new Map();
function tooMany(ip) {
  const now = Date.now();
  const list = (hits.get(ip) || []).filter((t) => now - t < 3600000);
  list.push(now);
  hits.set(ip, list);
  if (hits.size > 5000) hits.clear();
  return list.length > 20;
}

const PORT = process.env.PORT || 3000;
const PASSWORD = process.env.APP_PASSWORD || (process.env.NODE_ENV === 'production' ? '' : 'nutris');
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_DAYS = 30;
const CSS = fs.readFileSync(path.join(__dirname, 'public', 'style.css'));
// Public files: logo, home-screen icons, app manifest.
const STATIC = {};
for (const [file, type] of [['logo.png', 'image/png'], ['apple-touch-icon.png', 'image/png'], ['icon-192.png', 'image/png'], ['icon-512.png', 'image/png'],
  ['icon-maskable-512.png', 'image/png'], ['favicon-32.png', 'image/png'], ['manifest.webmanifest', 'application/manifest+json'], ['grid.js', 'text/javascript; charset=utf-8']]) {
  STATIC['/' + file] = { body: fs.readFileSync(path.join(__dirname, 'public', file)), type };
}
STATIC['/favicon.ico'] = STATIC['/favicon-32.png'];
STATIC['/apple-touch-icon-precomposed.png'] = STATIC['/apple-touch-icon.png'];

// ---------- sessions (signed cookie) ----------
function sign(v) { return crypto.createHmac('sha256', SECRET).update(v).digest('hex'); }
function makeSession() {
  const exp = String(Date.now() + SESSION_DAYS * 86400000);
  return `${exp}.${sign(exp)}`;
}
function validSession(tok) {
  if (!tok) return false;
  const [exp, sig] = tok.split('.');
  if (!exp || !sig) return false;
  const good = sign(exp);
  if (sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return false;
  return Number(exp) > Date.now();
}
function passwordOk(p) {
  if (!PASSWORD) return false;
  const a = crypto.createHash('sha256').update(String(p)).digest();
  const b = crypto.createHash('sha256').update(PASSWORD).digest();
  return crypto.timingSafeEqual(a, b);
}

// ---------- responses ----------
function send(res, status, html, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin', ...headers });
  res.end(html);
}
function redirect(res, to, headers = {}) {
  res.writeHead(303, { Location: to, ...headers });
  res.end();
}

// ---------- data helpers ----------
const BOOKING_SELECT = `SELECT b.*, n.name AS nurse_name FROM bookings b LEFT JOIN nurses n ON n.id = b.nurse_id`;

function cleanBooking(f) {
  const state = STATES.includes(f.state) ? f.state : null;
  const doc = (v) => (DOC_STATUSES.includes(v) ? v : "Don't have it");
  return {
    dme_date: /^\d{4}-\d{2}-\d{2}$/.test(f.dme_date || '') ? f.dme_date : null,
    dme_time: f.dme_time || null,
    law_firm: f.law_firm?.trim() || null,
    requested_by: f.requested_by?.trim() || null,
    requested_email: EMAIL_RE.test((f.requested_email || '').trim()) ? f.requested_email.trim() : null,
    client_name: f.client_name?.trim() || null,
    client_phone: f.client_phone?.trim() || null,
    address: f.address?.trim() || null,
    city: f.city?.trim() || null,
    state,
    doctor: f.doctor?.trim() || null,
    demand_status: doc(f.demand_status),
    response_status: doc(f.response_status),
    client_called: f.client_called ? 1 : 0,
    summary_sent: f.summary_sent ? 1 : 0,
    cancelled: f.cancelled ? 1 : 0,
    notes: f.notes?.trim() || null,
    date_received: /^\d{4}-\d{2}-\d{2}$/.test(f.date_received || '') ? f.date_received : null,
    language: f.language?.trim() || null,
    fee: f.fee?.trim() || null,
    missing_info: f.missing_info?.trim() || null,
    invoice_approved: f.invoice_approved ? 1 : 0,
    report_received: f.report_received ? 1 : 0,
    invoice_number: f.invoice_number?.trim() || null,
  };
}

function cleanNurse(f) {
  const int = (v, d) => (v === '' || v === undefined || Number.isNaN(parseInt(v, 10)) ? d : parseInt(v, 10));
  return {
    name: f.name?.trim() || null,
    phone: f.phone?.trim() || null,
    state: STATES.includes(f.state) ? f.state : null,
    city: f.city?.trim() || null,
    priority: int(f.priority, 99),
    weekly_promise: int(f.weekly_promise, 0),
    radius_miles: int(f.radius_miles, null),
    active: f.active ? 1 : 0,
    notes: f.notes?.trim() || null,
  };
}

// Nurses for a booking's state in dispatch order:
// anyone below their promised weekly appointments first, then by priority.
function candidates(b) {
  const [ws, we] = weekRange(b.dme_date);
  return db.prepare(`
    SELECT n.*, (SELECT COUNT(*) FROM bookings x WHERE x.nurse_id = n.id AND x.cancelled = 0
                 AND x.dme_date BETWEEN ? AND ?) AS week_count
    FROM nurses n WHERE n.active = 1 AND n.state = ?`).all(ws, we, b.state)
    .map((n) => ({ ...n, owed: n.weekly_promise > 0 && n.week_count < n.weekly_promise ? 1 : 0 }))
    .sort((a, c) => c.owed - a.owed || a.priority - c.priority || a.name.localeCompare(c.name));
}

const BOOKING_COLS = ['dme_date', 'dme_time', 'law_firm', 'requested_by', 'requested_email', 'client_name', 'client_phone', 'address', 'city', 'state', 'doctor',
  'demand_status', 'response_status', 'client_called', 'summary_sent', 'cancelled', 'notes', 'firm_id', 'source',
  'date_received', 'language', 'fee', 'missing_info', 'invoice_approved', 'report_received', 'invoice_number', 'nurse_id'];
function insertBooking(b) {
  const row = Object.fromEntries(BOOKING_COLS.map((c) => [c, b[c] ?? null]));
  row.source = b.source || 'staff';
  return db.prepare(`INSERT INTO bookings (${BOOKING_COLS.join(', ')}) VALUES (${BOOKING_COLS.map((c) => ':' + c).join(', ')})`).run(row).lastInsertRowid;
}

function cleanFirm(f) {
  return {
    name: f.name?.trim() || null,
    contact_name: f.contact_name?.trim() || null,
    email: EMAIL_RE.test((f.email || '').trim()) ? f.email.trim() : null,
    phone: f.phone?.trim() || null,
  };
}

function csvCell(v) {
  const s = v === null || v === undefined ? '' : String(v);
  const safe = /^[=+\-@]/.test(s) ? "'" + s : s; // stop spreadsheets running it as a formula
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

// ---------- routes ----------
async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const m = req.method;

  if (p === '/style.css') { res.writeHead(200, { 'Content-Type': 'text/css', 'Cache-Control': 'public, max-age=3600' }); return res.end(CSS); }
  if (STATIC[p]) { res.writeHead(200, { 'Content-Type': STATIC[p].type, 'Cache-Control': 'public, max-age=86400' }); return res.end(STATIC[p].body); }
  if (p === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }

  if (p === '/login' && m === 'GET') return send(res, 200, V.loginPage(PASSWORD ? '' : 'APP_PASSWORD is not set on the server.'));
  if (p === '/login' && m === 'POST') {
    const f = await readBody(req);
    if (!passwordOk(f.password)) return send(res, 401, V.loginPage('Wrong password.'));
    const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
    return redirect(res, '/', { 'Set-Cookie': `ns=${makeSession()}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure}` });
  }
  if (p === '/logout') return redirect(res, '/login', { 'Set-Cookie': 'ns=; HttpOnly; Path=/; Max-Age=0' });

  // Public booking form for law firms (no login; each firm has its own link).
  let mm;
  if ((mm = p.match(/^\/r\/([A-Za-z0-9_-]{8,40})$/))) {
    const firm = db.prepare('SELECT * FROM firms WHERE token = ? AND active = 1').get(mm[1]);
    if (!firm) return send(res, 404, V.requestGone());
    if (m === 'GET') return send(res, 200, V.requestPage(firm));
    if (m === 'POST') {
      const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
      if (tooMany(ip)) return send(res, 429, V.requestPage(firm, {}, 'Too many requests from this connection. Please call 661-362-8333.'));
      let parsed;
      try { parsed = parseMultipart(await readRaw(req, 2 * FIRM_FILE_MAX + 2 * MB), req.headers['content-type']); }
      catch (e) { return send(res, 413, V.requestPage(firm, {}, 'Those files are too large. Each file can be up to 15 MB.')); }
      const f = parsed.fields;
      if (f.website) return send(res, 200, V.requestThanks(firm, { client_name: f.client_name || '', dme_date: '' })); // bots fill the hidden field
      const b = cleanBooking({ ...f, demand_status: f.demand_status, response_status: f.response_status });
      b.law_firm = firm.is_general ? b.law_firm : firm.name;
      b.firm_id = firm.is_general ? null : firm.id;
      b.source = 'form';
      b.date_received = today();
      b.client_called = 0; b.summary_sent = 0; b.cancelled = 0;
      const missing = !b.dme_date || !b.dme_time || !b.client_name || !b.client_phone || !b.address || !b.city || !b.state || !b.requested_by || !b.requested_email || !b.law_firm;
      if (missing) return send(res, 400, V.requestPage(firm, f, 'Please fill in every field marked with *. If you attached files, attach them again.'));
      if (b.dme_date < today()) return send(res, 400, V.requestPage(firm, f, 'The exam date is in the past. Please check the date.'));
      for (const k of ['demand', 'response']) {
        const file = parsed.files[`${k}_file`];
        if (file && (file.data.length > FIRM_FILE_MAX || !ALLOWED_EXT.has(fileExt(file.filename)))) return send(res, 400, V.requestPage(firm, f, 'One of the files is too large or not a supported type. Use PDF, Word or a photo, up to 15 MB.'));
      }
      b.demand_status = parsed.files.demand_file ? 'Received' : (b.demand_status === "Won't have it" ? b.demand_status : "Don't have it yet");
      b.response_status = parsed.files.response_file ? 'Received' : (b.response_status === "Won't have it" ? b.response_status : "Don't have it yet");
      const id = insertBooking(b);
      for (const k of ['demand', 'response']) saveDoc(id, k, parsed.files[`${k}_file`], FIRM_FILE_MAX, 'firm');
      return send(res, 200, V.requestThanks(firm, b));
    }
  }

  if (!validSession(parseCookies(req).ns)) return redirect(res, '/login');

  const msg = url.searchParams.get('msg') || '';
  const t = today();

  // Today
  if (p === '/' && m === 'GET') {
    const upcomingWhere = `b.cancelled = 0 AND b.dme_date >= ?`;
    const data = {
      needNurse: db.prepare(`${BOOKING_SELECT} WHERE ${upcomingWhere} AND b.nurse_id IS NULL ORDER BY b.dme_date, b.dme_time`).all(t),
      prepCalls: db.prepare(`${BOOKING_SELECT} WHERE ${upcomingWhere} AND b.dme_date <= ? AND b.nurse_id IS NOT NULL AND b.client_called = 0 ORDER BY b.dme_date, b.dme_time`).all(t, addDays(t, 2)),
      missingDocs: db.prepare(`${BOOKING_SELECT} WHERE ${upcomingWhere} AND (b.demand_status IN (?, ?) OR b.response_status IN (?, ?)) ORDER BY b.dme_date`).all(t, ...MISSING, ...MISSING),
      upcoming: db.prepare(`${BOOKING_SELECT} WHERE ${upcomingWhere} AND b.dme_date <= ? ORDER BY b.dme_date, b.dme_time`).all(t, addDays(t, 6)),
    };
    return send(res, 200, V.todayPage(data, msg));
  }

  // Bookings list
  if (p === '/bookings' && m === 'GET') {
    const show = ['upcoming', 'past', 'all'].includes(url.searchParams.get('show')) ? url.searchParams.get('show') : 'upcoming';
    const rows = show === 'upcoming'
      ? db.prepare(`${BOOKING_SELECT} WHERE b.dme_date >= ? ORDER BY b.dme_date, b.dme_time`).all(t)
      : show === 'past'
        ? db.prepare(`${BOOKING_SELECT} WHERE b.dme_date < ? ORDER BY b.dme_date DESC LIMIT 500`).all(t)
        : db.prepare(`${BOOKING_SELECT} ORDER BY b.dme_date DESC LIMIT 1000`).all();
    return send(res, 200, V.bookingsPage(rows, show, msg));
  }
  if (p === '/bookings/new' && m === 'GET') return send(res, 200, V.newBookingPage());
  if (p === '/bookings' && m === 'POST') {
    const b = cleanBooking(await readBody(req));
    b.date_received = b.date_received || today();
    if (!b.dme_date || !b.client_name || !b.state) return send(res, 400, V.layout('Missing info', '<section class="card"><p>Date, client name and state are required. <a href="javascript:history.back()">Go back</a></p></section>'));
    const newId = insertBooking(b);
    return redirect(res, `/bookings/${newId}?msg=${encodeURIComponent('Booking saved. Pick a nurse below.')}`);
  }

  if ((mm = p.match(/^\/bookings\/(\d+)(\/(assign|unassign|docs))?$/))) {
    const id = Number(mm[1]);
    const b = db.prepare(`${BOOKING_SELECT} WHERE b.id = ?`).get(id);
    if (!b) return send(res, 404, V.notFound());
    if (m === 'GET' && !mm[3]) {
      const nurse = b.nurse_id ? db.prepare('SELECT * FROM nurses WHERE id = ?').get(b.nurse_id) : null;
      const docs = db.prepare('SELECT * FROM documents WHERE booking_id = ? ORDER BY created_at').all(id);
      return send(res, 200, V.bookingPage(b, nurse, candidates(b), msg, docs));
    }
    if (m === 'POST' && mm[3] === 'assign') {
      const f = await readBody(req);
      const n = db.prepare('SELECT * FROM nurses WHERE id = ?').get(Number(f.nurse_id));
      if (!n) return redirect(res, `/bookings/${id}`);
      db.prepare('UPDATE bookings SET nurse_id = ?, client_called = 0 WHERE id = ?').run(n.id, id);
      return redirect(res, `/bookings/${id}?msg=${encodeURIComponent(`${n.name} assigned. Let the client know who their nurse is.`)}`);
    }
    if (m === 'POST' && mm[3] === 'docs') {
      let parsed;
      try { parsed = parseMultipart(await readRaw(req, STAFF_FILE_MAX + MB), req.headers['content-type']); }
      catch (e) { return redirect(res, `/bookings/${id}?msg=${encodeURIComponent('That file is too large. The limit is 150 MB.')}`); }
      const kind = DOC_KINDS.includes(parsed.fields.kind) ? parsed.fields.kind : 'other';
      const saved = saveDoc(id, kind, parsed.files.file, STAFF_FILE_MAX, 'staff');
      if (!saved) return redirect(res, `/bookings/${id}?msg=${encodeURIComponent('That file type is not supported.')}`);
      if (kind === 'demand') db.prepare("UPDATE bookings SET demand_status = 'Received' WHERE id = ?").run(id);
      if (kind === 'response') db.prepare("UPDATE bookings SET response_status = 'Received' WHERE id = ?").run(id);
      return redirect(res, `/bookings/${id}?msg=${encodeURIComponent(`${saved} uploaded.`)}`);
    }
    if (m === 'POST' && mm[3] === 'unassign') {
      db.prepare('UPDATE bookings SET nurse_id = NULL, client_called = 0 WHERE id = ?').run(id);
      return redirect(res, `/bookings/${id}?msg=${encodeURIComponent('Nurse removed.')}`);
    }
    if (m === 'POST' && !mm[3]) {
      const c = cleanBooking(await readBody(req));
      if (!c.dme_date || !c.client_name || !c.state) return redirect(res, `/bookings/${id}?msg=${encodeURIComponent('Date, client name and state are required.')}`);
      db.prepare(`UPDATE bookings SET dme_date=:dme_date, dme_time=:dme_time, law_firm=:law_firm, requested_by=:requested_by, requested_email=:requested_email, client_name=:client_name, client_phone=:client_phone,
        address=:address, city=:city, state=:state, doctor=:doctor, demand_status=:demand_status, response_status=:response_status, client_called=:client_called,
        summary_sent=:summary_sent, cancelled=:cancelled, notes=:notes, date_received=:date_received, language=:language, fee=:fee, missing_info=:missing_info,
        invoice_approved=:invoice_approved, report_received=:report_received, invoice_number=:invoice_number WHERE id=:id`).run({ ...c, id });
      return redirect(res, `/bookings/${id}?msg=${encodeURIComponent('Saved.')}`);
    }
  }

  // Nurses
  if (p === '/nurses' && m === 'GET') return send(res, 200, V.nursesPage(db.prepare('SELECT * FROM nurses ORDER BY state, active DESC, priority, name').all(), msg));
  if (p === '/nurses/new' && m === 'GET') return send(res, 200, V.nurseEditPage({}));
  if (p === '/nurses' && m === 'POST') {
    const n = cleanNurse(await readBody(req));
    if (!n.name || !n.state) return send(res, 400, V.nurseEditPage(n, 'Name and state are required.'));
    db.prepare(`INSERT INTO nurses (name, phone, state, city, priority, weekly_promise, radius_miles, active, notes)
      VALUES (:name, :phone, :state, :city, :priority, :weekly_promise, :radius_miles, :active, :notes)`).run(n);
    return redirect(res, '/nurses');
  }
  if ((mm = p.match(/^\/nurses\/(\d+)$/))) {
    const id = Number(mm[1]);
    const n = db.prepare('SELECT * FROM nurses WHERE id = ?').get(id);
    if (!n) return send(res, 404, V.notFound());
    const hist = db.prepare(`${BOOKING_SELECT} WHERE b.nurse_id = ? ORDER BY b.dme_date DESC LIMIT 500`).all(id);
    if (m === 'GET') return send(res, 200, V.nurseEditPage(n, msg, hist));
    if (m === 'POST') {
      const c = cleanNurse(await readBody(req));
      if (!c.name || !c.state) return send(res, 400, V.nurseEditPage({ ...c, id }, 'Name and state are required.'));
      db.prepare(`UPDATE nurses SET name=:name, phone=:phone, state=:state, city=:city, priority=:priority, weekly_promise=:weekly_promise,
        radius_miles=:radius_miles, active=:active, notes=:notes WHERE id=:id`).run({ ...c, id });
      return redirect(res, `/nurses/${id}?msg=Saved.`);
    }
  }

  // Law firms and their booking links
  const base = `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}`;
  if (p === '/firms' && m === 'GET') return send(res, 200, V.firmsPage(db.prepare('SELECT * FROM firms WHERE active = 1 OR is_general = 0 ORDER BY is_general DESC, name').all(), base, msg));
  if (p === '/firms/new' && m === 'GET') return send(res, 200, V.firmEditPage({}));
  if (p === '/firms' && m === 'POST') {
    const f = cleanFirm(await readBody(req));
    if (!f.name) return send(res, 400, V.firmEditPage(f, 'Firm name is required.'));
    db.prepare('INSERT INTO firms (name, contact_name, email, phone, token) VALUES (:name, :contact_name, :email, :phone, :token)').run({ ...f, token: db.newToken() });
    return redirect(res, '/firms');
  }
  if ((mm = p.match(/^\/firms\/(\d+)$/))) {
    const id = Number(mm[1]);
    const f = db.prepare('SELECT * FROM firms WHERE id = ? AND is_general = 0').get(id);
    if (!f) return send(res, 404, V.notFound());
    const hist = db.prepare(`${BOOKING_SELECT} WHERE b.firm_id = ? OR (b.firm_id IS NULL AND lower(b.law_firm) = lower(?)) ORDER BY b.dme_date DESC LIMIT 500`).all(id, f.name);
    if (m === 'GET') return send(res, 200, V.firmEditPage(f, msg, hist));
    if (m === 'POST') {
      const body = await readBody(req);
      const c = cleanFirm(body);
      if (!c.name) return send(res, 400, V.firmEditPage({ ...c, id }, 'Firm name is required.', hist));
      db.prepare('UPDATE firms SET name=:name, contact_name=:contact_name, email=:email, phone=:phone, active=:active WHERE id=:id').run({ ...c, active: body.active ? 1 : 0, id });
      return redirect(res, `/firms/${id}?msg=Saved.`);
    }
  }

  // Paste-in import of nurses or law firms: preview first, then add.
  if ((mm = p.match(/^\/import\/(nurses|firms)$/))) {
    const kind = mm[1];
    if (m === 'GET') return send(res, 200, V.importPage(kind));
    if (m === 'POST') {
      const f = await readBody(req, 2e6);
      const text = f.data || '';
      const parsed = kind === 'nurses' ? readNurses(text) : readFirms(text);
      const exists = kind === 'nurses'
        ? (i) => !!db.prepare('SELECT 1 FROM nurses WHERE lower(name) = lower(?) AND state = ?').get(i.name, i.state)
        : (i) => !!db.prepare('SELECT 1 FROM firms WHERE lower(name) = lower(?) AND is_general = 0').get(i.name);
      const seen = new Set();
      parsed.items.forEach((i) => {
        const ok = !i.problem || i.warnOnly;
        const key = `${(i.name || '').toLowerCase()}|${i.state || ''}`;
        i.duplicate = ok && (exists(i) || seen.has(key));
        seen.add(key);
      });
      if (f.step !== 'import') return send(res, 200, V.importPage(kind, text, parsed));
      const toAdd = parsed.items.filter((i) => (!i.problem || i.warnOnly) && !i.duplicate);
      const insNurse = db.prepare(`INSERT INTO nurses (name, phone, state, city, priority, weekly_promise, radius_miles, active, notes)
        VALUES (:name, :phone, :state, :city, :priority, :weekly_promise, :radius_miles, 1, :notes)`);
      const insFirm = db.prepare('INSERT INTO firms (name, contact_name, email, phone, token) VALUES (:name, :contact_name, :email, :phone, :token)');
      db.exec('BEGIN');
      try {
        for (const i of toAdd) {
          if (kind === 'nurses') insNurse.run({ name: i.name, phone: i.phone, state: i.state, city: i.city, priority: i.priority, weekly_promise: i.weekly_promise, radius_miles: i.radius_miles, notes: i.notes });
          else insFirm.run({ name: i.name, contact_name: i.contact_name, email: i.email, phone: i.phone, token: db.newToken() });
        }
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      return redirect(res, `/${kind}?msg=${encodeURIComponent(`${toAdd.length} ${kind === 'nurses' ? 'nurse' : 'firm'}${toAdd.length === 1 ? '' : 's'} added.`)}`);
    }
  }

  // Paste-in import of bookings from the office spreadsheet. Creates missing law firms and nurses.
  if (p === '/import/bookings') {
    if (m === 'GET') return send(res, 200, V.bookingImportPage('', Number(t.slice(0, 4))));
    if (m === 'POST') {
      const f = await readBody(req, 8e6);
      const text = f.data || '';
      const year = /^\d{4}$/.test(f.year || '') ? Number(f.year) : Number(t.slice(0, 4));
      const parsed = readBookings(text, year);
      const firmByName = new Map(db.prepare('SELECT id, name FROM firms WHERE is_general = 0').all().map((x) => [x.name.toLowerCase(), x.id]));
      const nurseByName = new Map(db.prepare('SELECT id, name FROM nurses').all().map((x) => [x.name.toLowerCase(), x.id]));
      const seen = new Set();
      parsed.items.forEach((i) => {
        if (i.problem) return;
        const key = `${i.client_name.toLowerCase()}|${i.dme_date}|${i.dme_time || ''}`;
        i.duplicate = seen.has(key) || !!db.prepare('SELECT 1 FROM bookings WHERE lower(client_name) = ? AND dme_date = ? AND IFNULL(dme_time, \'\') = ?').get(i.client_name.toLowerCase(), i.dme_date, i.dme_time || '');
        seen.add(key);
      });
      const good = parsed.items.filter((i) => !i.problem && !i.duplicate);
      const newFirms = [...new Set(good.map((i) => i.law_firm).filter((n) => n && !firmByName.has(n.toLowerCase())))];
      const newNurses = [...new Set(good.map((i) => i.nurse).filter((n) => n && !nurseByName.has(n.toLowerCase())))];
      if (f.step !== 'import') return send(res, 200, V.bookingImportPage(text, year, { ...parsed, newFirms, newNurses }));

      // Most common contact and email per firm; most common state per nurse.
      const top = (arr) => { const c = {}; arr.filter(Boolean).forEach((v) => (c[v] = (c[v] || 0) + 1)); return Object.entries(c).sort((a, b) => b[1] - a[1])[0]?.[0] || null; };
      db.exec('BEGIN');
      try {
        for (const name of newFirms) {
          const rows = good.filter((i) => i.law_firm === name);
          // Keep each contact with their own email: pick the most common contact+email pair.
          const pair = top(rows.filter((i) => i.requested_by || i.requested_email).map((i) => JSON.stringify([i.requested_by || null, i.requested_email || null])));
          const [contact, email] = pair ? JSON.parse(pair) : [null, null];
          const r = db.prepare('INSERT INTO firms (name, contact_name, email, token) VALUES (?, ?, ?, ?)').run(name, contact, email, db.newToken());
          firmByName.set(name.toLowerCase(), Number(r.lastInsertRowid));
        }
        for (const name of newNurses) {
          const st = top(good.filter((i) => i.nurse === name).map((i) => i.state)) || 'CA';
          const r = db.prepare('INSERT INTO nurses (name, state, priority, weekly_promise, active, notes) VALUES (?, ?, 99, 0, 1, ?)').run(name, st, 'Added from the bookings spreadsheet. Add phone and priority.');
          nurseByName.set(name.toLowerCase(), Number(r.lastInsertRowid));
        }
        for (const i of good) {
          insertBooking({ ...i, firm_id: i.law_firm ? firmByName.get(i.law_firm.toLowerCase()) : null, nurse_id: i.nurse ? nurseByName.get(i.nurse.toLowerCase()) : null,
            client_called: i.dme_date < t ? 1 : 0, summary_sent: i.report_received, source: 'import' });
        }
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      return redirect(res, `/bookings?show=all&msg=${encodeURIComponent(`${good.length} bookings added, with ${newFirms.length} new law firms and ${newNurses.length} new nurses.`)}`);
    }
  }

  // Document download (signed-in staff only)
  if ((mm = p.match(/^\/docs\/(\d+)$/)) && m === 'GET') {
    const d = db.prepare('SELECT * FROM documents WHERE id = ?').get(Number(mm[1]));
    const file = d && path.join(db.DOCS_DIR, path.basename(d.stored));
    if (!d || !fs.existsSync(file)) return send(res, 404, V.notFound());
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': fs.statSync(file).size, 'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': `attachment; filename="${d.filename.replace(/"/g, '')}"` });
    return fs.createReadStream(file).pipe(res);
  }

  // CSV export (to paste into the hub sheet)
  if (p === '/export/bookings.csv' && m === 'GET') {
    const rows = db.prepare(`${BOOKING_SELECT} ORDER BY b.dme_date`).all();
    const cols = [['dme_date', 'DME date'], ['dme_time', 'DME time'], ['law_firm', 'Law firm'], ['requested_by', 'Requested by'], ['client_name', 'Client name'],
      ['client_phone', 'Client phone'], ['address', 'Location address'], ['city', 'City'], ['state', 'State'], ['doctor', 'Doctor'], ['nurse_name', 'Nurse assigned'],
      ['demand_status', 'Demand letter'], ['response_status', 'Response letter'], ['client_called', 'Client called'], ['summary_sent', 'Summary sent'], ['notes', 'Notes'],
      ['date_received', 'Date received'], ['language', 'Language'], ['fee', 'Fee'], ['missing_info', 'Missing info'], ['cancelled', 'Cancelled'],
      ['invoice_approved', 'Invoice approved'], ['report_received', 'Report & audio received'], ['invoice_number', 'Invoice #']];
    const lines = [cols.map((c) => c[1]).join(',')].concat(rows.map((r) => cols.map(([k]) => csvCell(
      ['client_called', 'summary_sent', 'cancelled', 'invoice_approved', 'report_received'].includes(k) ? (r[k] ? 'TRUE' : 'FALSE') : r[k])).join(',')));
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="nutris-bookings-${t}.csv"` });
    return res.end(lines.join('\n'));
  }

  return send(res, 404, V.notFound());
}

http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    console.error(err);
    if (!res.headersSent) send(res, 500, V.layout('Error', '<section class="card"><h1>Something went wrong</h1><p><a href="/">Back to Today</a></p></section>'));
  });
}).listen(PORT, () => console.log(`Nutris app on port ${PORT}`));
