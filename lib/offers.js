'use strict';
// "Ask nurses first": rank who is closest and free, ask several at once by email and in the nurse app,
// and assign the job to the first nurse who says yes.
const crypto = require('node:crypto');
const db = require('./db');
const addr = require('./addr');
const { prettyDate, prettyTime, addDays } = require('./util');

db.exec(`CREATE TABLE IF NOT EXISTS job_offers (
  id INTEGER PRIMARY KEY AUTOINCREMENT, booking_id INTEGER NOT NULL, nurse_id INTEGER NOT NULL, token TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'asked', note TEXT, reason TEXT, miles REAL,
  asked_at TEXT NOT NULL DEFAULT (datetime('now')), answered_at TEXT)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_job_offers_booking ON job_offers(booking_id)');
db.exec('CREATE INDEX IF NOT EXISTS idx_job_offers_nurse ON job_offers(nurse_id, status)');

let hooks = { logEvent: () => {}, emit: () => {}, mailer: null, onAssign: () => 0, candidates: () => [], officeEmail: '' };
function register(h) { hooks = { ...hooks, ...h }; }

const EXAM_MIN = 120;   // an exam is assumed to hold the nurse for about two hours
const MPH = 30;         // average driving speed used for "can she get there in time"
const BUFFER_MIN = 15;  // parking, check-in
const ROAD = 1.25;      // straight-line miles to road miles

const minutes = (t) => { const m = /^(\d{1,2}):(\d{2})/.exec(t || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
function milesBetween(a, b) {
  if (!a || !b) return null;
  const rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(h)) * ROAD;
}
const jobPlace = (b) => (/^\d{5}/.test(String(b.zip || '').trim()) ? String(b.zip).trim().slice(0, 5) : [b.address, b.city, b.state].filter(Boolean).join(', ') || '');
const jobPlaceLoose = (b) => [b.city, b.state].filter(Boolean).join(', ');
const nursePlace = (n) => (/^\d{5}/.test(String(n.zip || '').trim()) ? String(n.zip).trim().slice(0, 5) : [n.city, n.state].filter(Boolean).join(', '));

// Look up many places at once, a few at a time, and stop waiting after a few seconds (the rest finish in the background).
async function locate(places, waitMs = 6000) {
  const todo = [...new Set(places.filter(Boolean))].filter((q) => !addr.geoCached(q));
  if (!todo.length) return;
  let i = 0;
  const worker = async () => { while (i < todo.length) { const q = todo[i++]; await addr.geocode(q); } };
  const all = Promise.all(Array.from({ length: Math.min(6, todo.length) }, worker));
  await Promise.race([all, new Promise((r) => setTimeout(r, waitMs))]);
}
const where = (q) => { const g = q ? addr.geoCached(q) : null; return g && !g.miss ? g : null; };

// Every active nurse in the job's state, best choice first, with distance and schedule checks.
async function rank(b) {
  const list = hooks.candidates(b);
  const others = db.prepare(`SELECT id, nurse_id, dme_time, address, city, state, zip, client_name FROM bookings WHERE dme_date = ? AND cancelled = 0 AND nurse_id IS NOT NULL AND id != ?`).all(b.dme_date, b.id);
  await locate([jobPlace(b), jobPlaceLoose(b), ...list.map(nursePlace), ...others.map(jobPlace), ...others.map(jobPlaceLoose)]);
  const here = where(jobPlace(b)) || where(jobPlaceLoose(b));
  const start = minutes(b.dme_time);
  const asked = new Map(db.prepare('SELECT * FROM job_offers WHERE booking_id = ? ORDER BY id').all(b.id).map((o) => [o.nurse_id, o]));
  const out = list.map((n) => {
    const home = where(nursePlace(n));
    const miles = milesBetween(home, here);
    const flags = []; let level = 0; // 0 free, 1 heads-up, 2 tight, 3 cannot
    if (n.away) { level = 3; flags.push({ level: 3, text: `Away ${prettyDate(n.away.start_date)} to ${prettyDate(n.away.end_date)}` }); }
    for (const o of others.filter((x) => x.nurse_id === n.id)) {
      const oStart = minutes(o.dme_time), oPlace = where(jobPlace(o)) || where(jobPlaceLoose(o));
      const between = milesBetween(oPlace, here);
      const label = `${o.dme_time ? prettyTime(o.dme_time) : 'another job'}${o.city ? ' in ' + o.city : ''}`;
      if (start == null || oStart == null) { level = Math.max(level, 2); flags.push({ level: 2, text: `Also has ${label} that day (a time is missing, check by hand)` }); continue; }
      const gap = oStart <= start ? start - (oStart + EXAM_MIN) : oStart - (start + EXAM_MIN);
      const drive = (between != null ? (between / MPH) * 60 : (String(o.city || '').toLowerCase() === String(b.city || '').toLowerCase() ? 15 : 45)) + BUFFER_MIN;
      const far = between != null ? `, ${Math.round(between)} mi apart` : '';
      if (gap < 0) { level = 3; flags.push({ level: 3, text: `Busy: has ${label} at the same time` }); }
      else if (gap < drive) { level = 3; flags.push({ level: 3, text: `Cannot make it: ${label}${far}, only ${Math.round(gap)} min between jobs (needs about ${Math.round(drive)})` }); }
      else if (gap < drive + 30) { level = Math.max(level, 2); flags.push({ level: 2, text: `Tight: ${label}${far}, ${Math.round(gap)} min between jobs` }); }
      else { level = Math.max(level, 1); flags.push({ level: 1, text: `Also has ${label}${far}, enough time between` }); }
    }
    if (miles != null && n.radius_miles && miles > n.radius_miles) { level = Math.max(level, 2); flags.push({ level: 2, text: `Outside her ${n.radius_miles}-mile limit` }); }
    return { ...n, miles, flags, level, offer: asked.get(n.id) || null, canEmail: !!n.email, inApp: !!n.password_hash };
  });
  // Free nurses first, closest first; anyone who cannot make it goes to the bottom.
  out.sort((a, c) => (a.level === 3 ? 1 : 0) - (c.level === 3 ? 1 : 0) || (a.miles == null ? 1 : 0) - (c.miles == null ? 1 : 0) || (a.miles ?? 0) - (c.miles ?? 0)
    || (a.level - c.level) || c.owed - a.owed || a.priority - c.priority || a.name.localeCompare(c.name));
  return { nurses: out, located: !!here, mapsOn: addr.googleOn() };
}

// What a nurse is told about a job before she takes it: enough to decide, without the client's name or number.
function facts(b, n, miles) {
  const sameDay = db.prepare('SELECT dme_time, city FROM bookings WHERE nurse_id = ? AND dme_date = ? AND cancelled = 0 AND id != ? ORDER BY dme_time').all(n.id, b.dme_date, b.id);
  return [
    ['Date', prettyDate(b.dme_date)],
    ['Time', b.dme_time ? prettyTime(b.dme_time) : 'To be confirmed'],
    ['Location', [b.address, b.city, [b.state, b.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ') || 'To be confirmed'],
    miles != null && ['Distance', `About ${Math.max(1, Math.round(miles))} miles from ${n.zip ? 'your ZIP code ' + String(n.zip).slice(0, 5) : n.city || 'you'}`],
    b.exam_type && ['Type of exam', b.exam_type],
    b.doctor && ['Doctor', b.doctor],
    b.language && ['Language', `${b.language} (client's preferred language)`],
    sameDay.length && ['Your other jobs that day', sameDay.map((o) => `${o.dme_time ? prettyTime(o.dme_time) : 'time to come'}${o.city ? ' in ' + o.city : ''}`).join('; ')],
  ].filter(Boolean);
}

const openFor = (bookingId) => db.prepare("SELECT o.*, n.name, n.email FROM job_offers o JOIN nurses n ON n.id = o.nurse_id WHERE o.booking_id = ? AND o.status = 'asked'").all(bookingId);
const forBooking = (bookingId) => db.prepare('SELECT o.*, n.name FROM job_offers o JOIN nurses n ON n.id = o.nurse_id WHERE o.booking_id = ? ORDER BY o.id').all(bookingId);
const byToken = (token) => (/^[a-f0-9]{32}$/.test(String(token || '')) ? db.prepare('SELECT * FROM job_offers WHERE token = ?').get(token) : null);
const forNurse = (nurseId) => db.prepare(`SELECT o.*, b.dme_date FROM job_offers o JOIN bookings b ON b.id = o.booking_id
  WHERE o.nurse_id = ? AND o.status = 'asked' AND b.cancelled = 0 AND b.nurse_id IS NULL AND b.dme_date >= date('now', '-1 day') ORDER BY b.dme_date, b.dme_time`).all(nurseId);

// Ask the chosen nurses. Each gets an email with a reply link, and the offer shows in her nurse app.
async function ask(b, nurseIds, note, base) {
  const ranked = await rank(b);
  const asked = [], skipped = [];
  for (const id of nurseIds) {
    const n = ranked.nurses.find((x) => x.id === Number(id));
    if (!n) continue;
    if (!n.email && !n.password_hash && !n.phone) { skipped.push(n.name); continue; } // no way to reach her at all
    if (n.offer && n.offer.status === 'asked') { skipped.push(n.name); continue; }
    const token = crypto.randomBytes(16).toString('hex');
    db.prepare('DELETE FROM job_offers WHERE booking_id = ? AND nurse_id = ?').run(b.id, n.id);
    db.prepare('INSERT INTO job_offers (booking_id, nurse_id, token, note, miles) VALUES (?, ?, ?, ?, ?)').run(b.id, n.id, token, note || null, n.miles);
    if (n.email && hooks.mailer) {
      const lines = facts(b, n, n.miles).map(([k, v]) => `${k}: ${v}`).join('\n');
      hooks.mailer.queueEmail({ to: n.email, kind: 'job-offer', bookingId: b.id, recipient: 'nurse',
        subject: `Can you take this exam? ${prettyDate(b.dme_date)}${b.dme_time ? ' at ' + prettyTime(b.dme_time) : ''}${b.city ? ', ' + b.city : ''}`,
        text: `Hi ${String(n.name).split(' ')[0]},\n\nNutris has an exam that needs a nurse. Can you take it?\n\n${lines}${note ? `\nNote from the office: ${note}` : ''}\n\nPlease answer Yes or No here:\n\n${base}/o/${token}\n\nThe first nurse to say yes gets the job, so answer as soon as you can. If you say yes, the client's details and the documents appear in your Nutris account.\n\nThank you,\nNutris` });
    }
    // A text too, only for nurses who turned text alerts on themselves, and only once a texting number is connected.
    if (n.sms_consent_at && n.phone && hooks.mailer && hooks.mailer.textEnabled()) {
      hooks.mailer.queueText({ to: n.phone, kind: 'job-offer', bookingId: b.id, recipient: 'nurse',
        text: `Nutris: Can you take an exam on ${prettyDate(b.dme_date)}${b.dme_time ? ' at ' + prettyTime(b.dme_time) : ''}${b.city ? ' in ' + b.city + (b.state ? ', ' + b.state : '') : ''}${n.miles != null ? ` (about ${Math.round(n.miles)} miles from you)` : ''}? Answer Yes or No: ${base}/o/${token} Reply STOP to opt out.` });
    }
    asked.push(n.name);
  }
  if (asked.length) { hooks.logEvent(b.id, `Asked ${asked.length} nurse${asked.length === 1 ? '' : 's'} if they can take this job: ${asked.join(', ')}`); hooks.emit({ t: 'change', b: b.id }); }
  return { asked, skipped };
}

// Tell everyone still waiting that the job is no longer open.
function closeOthers(b, exceptNurseId, why, base) {
  for (const o of openFor(b.id)) {
    if (o.nurse_id === exceptNurseId) continue;
    db.prepare("UPDATE job_offers SET status = ?, answered_at = datetime('now') WHERE id = ?").run(why === 'stopped' ? 'stopped' : 'filled', o.id);
    if (o.email && hooks.mailer) hooks.mailer.queueEmail({ to: o.email, kind: 'job-offer-closed', bookingId: b.id, recipient: 'nurse',
      subject: `No longer needed: exam on ${prettyDate(b.dme_date)}${b.city ? ' in ' + b.city : ''}`,
      text: `Hi ${String(o.name).split(' ')[0]},\n\nThe exam on ${prettyDate(b.dme_date)}${b.dme_time ? ' at ' + prettyTime(b.dme_time) : ''}${b.city ? ' in ' + b.city : ''} ${why === 'stopped' ? 'no longer needs a nurse from this request' : 'has been covered by another nurse'}. There is nothing you need to do.\n\nThank you for being available,\nNutris` });
  }
}

// A nurse answers. Yes assigns her if the job is still open; the first yes wins.
function answer(offer, yes, reason, base) {
  const b = db.prepare('SELECT * FROM bookings WHERE id = ?').get(offer.booking_id);
  const n = db.prepare('SELECT * FROM nurses WHERE id = ?').get(offer.nurse_id);
  if (!b || !n) return { state: 'gone' };
  if (offer.status !== 'asked') return { state: offer.status === 'yes' ? 'yours' : offer.status === 'no' ? 'declined' : 'closed', b, n };
  if (b.cancelled) { db.prepare("UPDATE job_offers SET status = 'stopped', answered_at = datetime('now') WHERE id = ?").run(offer.id); return { state: 'closed', b, n }; }
  if (!yes) {
    db.prepare("UPDATE job_offers SET status = 'no', reason = ?, answered_at = datetime('now') WHERE id = ?").run(String(reason || '').trim().slice(0, 300) || null, offer.id);
    hooks.logEvent(b.id, `${n.name} said no to this job${reason ? `: ${String(reason).trim().slice(0, 200)}` : ''}`);
    hooks.emit({ t: 'msg', b: b.id, from: n.name, about: `${b.client_name || 'a job'} (said no)`, at: 'nurse' });
    const left = openFor(b.id).length;
    if (!left && hooks.mailer && hooks.officeEmail) hooks.mailer.queueEmail({ to: hooks.officeEmail, kind: 'job-offer-none', bookingId: b.id, recipient: 'office', subject: `Still needs a nurse: ${b.client_name}, ${prettyDate(b.dme_date)}`,
      text: `Everyone asked about job #${b.id} has now answered, and nobody has taken it yet. ${n.name} just said no.\n\nAsk more nurses here:\n\n${base}/bookings/${b.id}#nurse\n\nThank you,\nNutris app` });
    return { state: 'declined', b, n };
  }
  // Take the job only if nobody has it yet (one statement, so two yeses at the same moment cannot both win).
  const got = db.prepare('UPDATE bookings SET nurse_id = ?, client_called = 0 WHERE id = ? AND nurse_id IS NULL AND cancelled = 0').run(n.id, b.id).changes;
  if (!got) { db.prepare("UPDATE job_offers SET status = 'filled', answered_at = datetime('now') WHERE id = ?").run(offer.id); return { state: 'closed', b, n }; }
  db.prepare("UPDATE job_offers SET status = 'yes', answered_at = datetime('now') WHERE id = ?").run(offer.id);
  hooks.logEvent(b.id, `${n.name} said yes and was assigned automatically`);
  closeOthers(b, n.id, 'filled', base);
  let sent = 0; try { sent = hooks.onAssign(b.id, base) || 0; } catch (e) { console.error('After assignment:', e.message); }
  hooks.emit({ t: 'msg', b: b.id, from: n.name, about: `${b.client_name || 'a job'} (said YES, now assigned)`, at: 'nurse' });
  if (hooks.mailer && hooks.officeEmail) hooks.mailer.queueEmail({ to: hooks.officeEmail, kind: 'job-offer-yes', bookingId: b.id, recipient: 'office', subject: `${n.name} took the job: ${b.client_name}, ${prettyDate(b.dme_date)}`,
    text: `${n.name} said yes and is now assigned to job #${b.id}.\n\nClient: ${b.client_name}\nExam: ${prettyDate(b.dme_date)}${b.dme_time ? ' at ' + prettyTime(b.dme_time) : ''}\nLocation: ${[b.address, b.city, b.state].filter(Boolean).join(', ')}\n\nThe other nurses who were asked have been told it is covered.\n\n${base}/bookings/${b.id}\n\nThank you,\nNutris app` });
  return { state: 'yours', b: { ...b, nurse_id: n.id }, n, sent };
}

module.exports = { register, rank, ask, answer, closeOthers, facts, openFor, forBooking, forNurse, byToken, EXAM_MIN };
