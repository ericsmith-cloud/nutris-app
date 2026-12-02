// Nutris app: bookings, nurse roster, dispatch order, today list.
// No packages: Node's built-in http server and SQLite.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const db = require('./lib/db');
const V = require('./lib/views');
const { STATES, DOC_STATUSES, MISSING, today, addDays, weekRange, readBody, parseCookies } = require('./lib/util');

const PORT = process.env.PORT || 3000;
const PASSWORD = process.env.APP_PASSWORD || (process.env.NODE_ENV === 'production' ? '' : 'nutris');
const SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_DAYS = 30;
const CSS = fs.readFileSync(path.join(__dirname, 'public', 'style.css'));
const LOGO = fs.readFileSync(path.join(__dirname, 'public', 'logo.png'));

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
  if (p === '/logo.png') { res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' }); return res.end(LOGO); }
  if (p === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }

  if (p === '/login' && m === 'GET') return send(res, 200, V.loginPage(PASSWORD ? '' : 'APP_PASSWORD is not set on the server.'));
  if (p === '/login' && m === 'POST') {
    const f = await readBody(req);
    if (!passwordOk(f.password)) return send(res, 401, V.loginPage('Wrong password.'));
    const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
    return redirect(res, '/', { 'Set-Cookie': `ns=${makeSession()}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure}` });
  }
  if (p === '/logout') return redirect(res, '/login', { 'Set-Cookie': 'ns=; HttpOnly; Path=/; Max-Age=0' });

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
    return send(res, 200, V.bookingsPage(rows, show));
  }
  if (p === '/bookings/new' && m === 'GET') return send(res, 200, V.newBookingPage());
  if (p === '/bookings' && m === 'POST') {
    const b = cleanBooking(await readBody(req));
    if (!b.dme_date || !b.client_name || !b.state) return send(res, 400, V.layout('Missing info', '<section class="card"><p>Date, client name and state are required. <a href="javascript:history.back()">Go back</a></p></section>'));
    const r = db.prepare(`INSERT INTO bookings (dme_date, dme_time, law_firm, requested_by, client_name, client_phone, address, city, state, doctor, demand_status, response_status, client_called, summary_sent, cancelled, notes)
      VALUES (:dme_date, :dme_time, :law_firm, :requested_by, :client_name, :client_phone, :address, :city, :state, :doctor, :demand_status, :response_status, :client_called, :summary_sent, :cancelled, :notes)`).run(b);
    return redirect(res, `/bookings/${r.lastInsertRowid}?msg=${encodeURIComponent('Booking saved. Pick a nurse below.')}`);
  }

  let mm;
  if ((mm = p.match(/^\/bookings\/(\d+)(\/(assign|unassign))?$/))) {
    const id = Number(mm[1]);
    const b = db.prepare(`${BOOKING_SELECT} WHERE b.id = ?`).get(id);
    if (!b) return send(res, 404, V.notFound());
    if (m === 'GET' && !mm[3]) {
      const nurse = b.nurse_id ? db.prepare('SELECT * FROM nurses WHERE id = ?').get(b.nurse_id) : null;
      return send(res, 200, V.bookingPage(b, nurse, candidates(b), msg));
    }
    if (m === 'POST' && mm[3] === 'assign') {
      const f = await readBody(req);
      const n = db.prepare('SELECT * FROM nurses WHERE id = ?').get(Number(f.nurse_id));
      if (!n) return redirect(res, `/bookings/${id}`);
      db.prepare('UPDATE bookings SET nurse_id = ?, client_called = 0 WHERE id = ?').run(n.id, id);
      return redirect(res, `/bookings/${id}?msg=${encodeURIComponent(`${n.name} assigned. Let the client know who their nurse is.`)}`);
    }
    if (m === 'POST' && mm[3] === 'unassign') {
      db.prepare('UPDATE bookings SET nurse_id = NULL, client_called = 0 WHERE id = ?').run(id);
      return redirect(res, `/bookings/${id}?msg=${encodeURIComponent('Nurse removed.')}`);
    }
    if (m === 'POST' && !mm[3]) {
      const c = cleanBooking(await readBody(req));
      if (!c.dme_date || !c.client_name || !c.state) return redirect(res, `/bookings/${id}?msg=${encodeURIComponent('Date, client name and state are required.')}`);
      db.prepare(`UPDATE bookings SET dme_date=:dme_date, dme_time=:dme_time, law_firm=:law_firm, requested_by=:requested_by, client_name=:client_name, client_phone=:client_phone,
        address=:address, city=:city, state=:state, doctor=:doctor, demand_status=:demand_status, response_status=:response_status, client_called=:client_called,
        summary_sent=:summary_sent, cancelled=:cancelled, notes=:notes WHERE id=:id`).run({ ...c, id });
      return redirect(res, `/bookings/${id}?msg=${encodeURIComponent('Saved.')}`);
    }
  }

  // Nurses
  if (p === '/nurses' && m === 'GET') return send(res, 200, V.nursesPage(db.prepare('SELECT * FROM nurses ORDER BY state, active DESC, priority, name').all()));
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
    if (m === 'GET') return send(res, 200, V.nurseEditPage(n, msg));
    if (m === 'POST') {
      const c = cleanNurse(await readBody(req));
      if (!c.name || !c.state) return send(res, 400, V.nurseEditPage({ ...c, id }, 'Name and state are required.'));
      db.prepare(`UPDATE nurses SET name=:name, phone=:phone, state=:state, city=:city, priority=:priority, weekly_promise=:weekly_promise,
        radius_miles=:radius_miles, active=:active, notes=:notes WHERE id=:id`).run({ ...c, id });
      return redirect(res, `/nurses/${id}?msg=Saved.`);
    }
  }

  // CSV export (to paste into the hub sheet)
  if (p === '/export/bookings.csv' && m === 'GET') {
    const rows = db.prepare(`${BOOKING_SELECT} ORDER BY b.dme_date`).all();
    const cols = [['dme_date', 'DME date'], ['dme_time', 'DME time'], ['law_firm', 'Law firm'], ['requested_by', 'Requested by'], ['client_name', 'Client name'],
      ['client_phone', 'Client phone'], ['address', 'Location address'], ['city', 'City'], ['state', 'State'], ['doctor', 'Doctor'], ['nurse_name', 'Nurse assigned'],
      ['demand_status', 'Demand letter'], ['response_status', 'Response letter'], ['client_called', 'Client called'], ['summary_sent', 'Summary sent'], ['notes', 'Notes']];
    const lines = [cols.map((c) => c[1]).join(',')].concat(rows.map((r) => cols.map(([k]) => csvCell(
      k === 'client_called' || k === 'summary_sent' ? (r[k] ? 'TRUE' : 'FALSE') : r[k])).join(',')));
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
