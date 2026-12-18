// Nutris app: bookings, nurse roster, dispatch order, today list.
// No packages: Node's built-in http server and SQLite.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const db = require('./lib/db');
const V = require('./lib/views');
const NV = require('./lib/nurseviews');
const FV = require('./lib/firmviews');
const mailer = require('./lib/mailer');
const live = require('./lib/live');
const backup = require('./lib/backup');
const xero = require('./lib/xero');
const addr = require('./lib/addr');
const fees = require('./lib/fees');
const offers = require('./lib/offers');
const gmail = require('./lib/gmail');
const auto = require('./lib/auto');
const testdata = require('./lib/testdata');
const { STATES, DOC_STATUSES, MISSING, prettyTime, prettyDate, prettyStamp, today, addDays, weekRange, readBody, parseCookies } = require('./lib/util');
const { readRaw, parseMultipart } = require('./lib/multipart');
const { readNurses, readFirms, readBookings } = require('./lib/importer');

const MB = 1024 * 1024;
const FIRM_FILE_MAX = 15 * MB;      // per file on the public form
const STAFF_FILE_MAX = 150 * MB;    // per file when staff upload (audio recordings)
const ALLOWED_EXT = new Set(['pdf', 'doc', 'docx', 'txt', 'rtf', 'jpg', 'jpeg', 'png', 'heic', 'tif', 'tiff', 'mp3', 'm4a', 'wav', 'aac', 'ogg', 'wma', 'amr', 'mp4', 'mov']);
const DOC_KINDS = ['demand', 'response', 'summary', 'audio', 'other', 'invoice'];
// Nurses never see invoicing: invoice files (by type, or by a telltale file name) are hidden from the nurse app.
const nurseCanSee = (d) => d.kind !== 'invoice' && !/invoice|billing|receipt|statement/i.test(d.filename || '');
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

const HELP_HITS = new Map(); // help chat: questions per address in the last 10 minutes

// The app's public address, for links in emails.
function appUrl(req) {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, '');
  const proto = req.headers['x-forwarded-proto'] || (process.env.NODE_ENV === 'production' ? 'https' : 'http');
  return `${proto}://${req.headers.host}`;
}

// Firm documents a law firm may see: their own letters, not the nurse's summary or audio.
const FIRM_DOC_KINDS = ['demand', 'response', 'other'];

// Build and save a booking from a firm's form (public link or firm account). Returns { error } or { id, b }.
// Job Notes: the app records what happens to a booking (nurse assigned, details changed, files removed, paid...).
// Texts the office sends from its own phone: who still owes what (nurses, law firms) and exam reminders (clients).
function textGroups(t, base = '') {
  const rows = db.prepare(`SELECT b.*, n.name AS nname, n.phone AS nphone,
    (SELECT COUNT(*) FROM documents d WHERE d.booking_id = b.id AND d.kind = 'summary') AS has_summary,
    (SELECT COUNT(*) FROM documents d WHERE d.booking_id = b.id AND d.kind = 'audio') AS has_audio,
    (SELECT COUNT(*) FROM documents d WHERE d.booking_id = b.id AND d.kind = 'demand') AS has_demand,
    (SELECT COUNT(*) FROM documents d WHERE d.booking_id = b.id AND d.kind = 'response') AS has_response
    FROM bookings b LEFT JOIN nurses n ON n.id = b.nurse_id WHERE b.cancelled = 0 AND b.dme_date BETWEEN ? AND ? ORDER BY b.dme_date, b.dme_time`).all(addDays(t, -30), addDays(t, 14));
  const sent = new Map(db.prepare('SELECT who_key, MAX(created_at) AS at FROM texts_sent WHERE day = ? GROUP BY who_key').all(t).map((r) => [r.who_key, r.at]));
  const day = (ymd) => new Date(ymd + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  const whenText = (i) => `${i.date === t ? 'TODAY' : i.date === addDays(t, 1) ? `Tomorrow (${day(i.date)})` : day(i.date)}${i.time ? ' at ' + prettyTime(i.time) : ''}`;
  const by = new Map();
  const group = (key, kind, name, phone) => { if (!by.has(key)) by.set(key, { key, kind, name: name || 'No name', phone: phone || '', e164: mailer.e164(phone) || '', items: [] }); return by.get(key); };
  const item = (b, when, need) => ({ id: b.id, client: b.client_name || 'Client', phone: b.client_phone || '', where: [b.address, b.city, [b.state, b.zip].filter(Boolean).join(' ')].filter(Boolean).join(', '),
    firm: b.law_firm || '', doctor: b.doctor || '', nurse: b.nname || '', date: b.dme_date, time: b.dme_time, when, need, token: b.upload_token || '' });
  for (const b of rows) {
    const before = b.dme_date >= t;
    // Nurses: prep call in the next 3 days, summary and audio after the exam.
    if (b.nurse_id) {
      const need = [];
      if (before) { if (b.dme_date <= addDays(t, 3) && !b.client_called) need.push('prep call with the client'); }
      else if (!b.report_received) { if (!b.has_summary) need.push('nurse summary'); if (!b.has_audio) need.push('exam audio'); }
      if (need.length) group(`n:${b.nurse_id}`, 'nurse', b.nname, b.nphone).items.push(item(b, before ? 'before' : 'after', need));
    }
    if (!before) continue;
    // Law firms: anything still missing for an exam in the next 14 days.
    const fneed = [MISSING.includes(b.demand_status) && !b.has_demand && 'demand letter / exam notice', MISSING.includes(b.response_status) && !b.has_response && 'response / objection letter',
      !b.client_phone && "client's phone number", !(b.address && b.city) && 'exam address', !b.dme_time && 'exam time', !b.doctor && "doctor's name"].filter(Boolean);
    if (fneed.length) {
      const fk = mailer.e164(b.requested_phone) || `${b.law_firm || ''}|${b.requested_by || ''}`;
      const g = group(`f:${fk}`, 'firm', [b.requested_by, b.law_firm].filter(Boolean).join(', ') || 'Law firm', b.requested_phone);
      g.first = String(b.requested_by || '').split(' ')[0];
      g.items.push(item(b, 'before', fneed));
    }
    // Clients: a reminder for an exam in the next 3 days.
    if (b.dme_date <= addDays(t, 3)) group(`c:${b.id}`, 'client', b.client_name, b.client_phone).items.push(item(b, 'before', ['exam reminder']));
  }
  const link = base ? `${base}/nurse` : '';
  const nurseBlock = (i) => [`Client: ${i.client}${i.phone ? ', ' + i.phone : ''}`, `Exam: ${i.when === 'before' ? whenText(i) : day(i.date)}`, i.where && `Address: ${i.where}`, i.doctor && `Doctor: ${i.doctor}`,
    i.firm && `Law firm: ${i.firm}`, i.when === 'after' && `Still needed: ${i.need.join(' and ')}`].filter(Boolean).join('\n');
  const firmBlock = (i) => [`Client: ${i.client}`, `Exam: ${whenText(i)}`, i.where && `Address: ${i.where}`, `Still needed: ${i.need.join(', ')}`,
    base && i.token && i.need.some((x) => x.includes('letter')) && `Add the letters here: ${base}/u/${i.token}`].filter(Boolean).join('\n');
  const groups = [...by.values()];
  for (const g of groups) {
    const first = (g.kind === 'firm' ? g.first : String(g.name || '').split(' ')[0]) || '';
    if (g.kind === 'nurse') {
      const before = g.items.filter((i) => i.when === 'before');
      const after = g.items.filter((i) => i.when === 'after');
      let body;
      if (g.items.length === 1 && before.length) body = `Hi ${first || 'there'}, it's Nutris. Friendly reminder: please call your client before the exam, then mark the prep call done in the Nutris app.\n\n${nurseBlock(before[0])}`;
      else if (g.items.length === 1) body = `Hi ${first || 'there'}, it's Nutris. Thank you for covering this exam. We still need your ${after[0].need.join(' and ')}. Could you upload ${after[0].need.length > 1 ? 'them' : 'it'} in the Nutris app today?\n\n${nurseBlock(after[0])}`;
      else {
        const parts = [`Hi ${first || 'there'}, it's Nutris. A few things we still need from you:`];
        if (before.length) parts.push(`\nPREP CALLS (please call the client, then mark it done):\n\n${before.map(nurseBlock).join('\n\n')}`);
        if (after.length) parts.push(`\nFINISHED EXAMS (please upload today):\n\n${after.map(nurseBlock).join('\n\n')}`);
        body = parts.join('\n');
      }
      g.text = `${body}${link ? `\n\nNutris app: ${link}` : ''}\n\nThank you,\nNutris\n1-833-933-6363`;
      g.urgent = before.some((i) => i.date <= addDays(t, 1));
    } else if (g.kind === 'firm') {
      g.text = `Hello${first ? ' ' + first : ''}, this is Nutris. For ${g.items.length > 1 ? 'these upcoming exams' : 'this upcoming exam'} we still need a few things from your office:\n\n${g.items.map(firmBlock).join('\n\n')}\n\nYou can reply here or email ${V.OFFICE_EMAIL}.\n\nThank you for choosing Nutris\n1-833-933-6363`;
      g.urgent = g.items.some((i) => i.date <= addDays(t, 2));
    } else {
      const i = g.items[0];
      const nfirst = String(i.nurse || '').split(' ')[0];
      g.text = `Hello${first ? ' ' + first : ''}, this is Nutris. A Nutris nurse will be with you at your medical exam.\n\n${[`Exam: ${whenText(i)}`, i.where && `Address: ${i.where}`, i.doctor && `Doctor: ${i.doctor}`,
        nfirst ? `Your nurse: ${nfirst}, who will call you before the exam` : 'Your nurse will call you before the exam'].filter(Boolean).join('\n')}\n\nQuestions? Call 1-833-933-6363.\n\nThank you for choosing Nutris`;
      g.urgent = i.date <= addDays(t, 1);
    }
    g.textedAt = sent.has(g.key) ? prettyStamp(sent.get(g.key)).split(', ').pop() : '';
  }
  const order = { nurse: 0, firm: 1, client: 2 };
  groups.sort((x, y) => (x.textedAt ? 1 : 0) - (y.textedAt ? 1 : 0) || (y.urgent ? 1 : 0) - (x.urgent ? 1 : 0) || order[x.kind] - order[y.kind] || x.name.localeCompare(y.name));
  return groups;
}

// The office writes an in-app message to the nurse or the law firm on one exam. People with an account get an email nudge to open it.
function officeMessage(b, party, body, base) {
  db.prepare("INSERT INTO exam_notes (booking_id, nurse_id, author, body, party) VALUES (?, ?, 'office', ?, ?)").run(b.id, party === 'nurse' ? b.nurse_id : null, body, party);
  // The same words go out by email. The person can answer in their Nutris account or just reply to the email.
  const mail = (to, name, link, recipient) => mailer.queueEmail({ to, kind: 'message', bookingId: b.id, recipient, subject: `Message from Nutris about the exam on ${prettyDate(b.dme_date)}`,
    text: `Hello${name ? ' ' + String(name).split(' ')[0] : ''},\n\nA message from the Nutris office about the exam on ${prettyDate(b.dme_date)}${b.dme_time ? ' at ' + prettyTime(b.dme_time) : ''}:\n\n${body}\n\n${link ? `You can reply to this email, or answer in your Nutris account:\n\n${link}` : 'You can reply to this email.'}\n\n${recipient === 'nurse' ? 'Thank you,\nNutris' : 'Thank you for choosing Nutris'}` });
  let told = 0;
  if (party === 'nurse') {
    const n = b.nurse_id && db.prepare('SELECT * FROM nurses WHERE id = ?').get(b.nurse_id);
    if (n && n.email && mail(n.email, n.name, n.password_hash ? `${base}/nurse/b/${b.id}#notes` : '', 'nurse')) told++;
  } else {
    const users = db.prepare("SELECT * FROM firm_users WHERE status = 'active' AND (id = ? OR (firm_id IS NOT NULL AND firm_id = ?))").all(b.firm_user_id || 0, b.firm_id || 0);
    for (const u of users) if (mail(u.email, u.name, `${base}/firm/b/${b.id}#messages`, 'firm')) told++;
    if (!users.length && b.requested_email && mail(b.requested_email, b.requested_by, '', 'firm')) told++;
  }
  logEvent(b.id, `Office sent an app message to the ${party === 'nurse' ? 'nurse' : 'law firm'}`);
  return told;
}

function logEvent(bookingId, text) {
  try { db.prepare("INSERT INTO booking_activity (booking_id, body, kind) VALUES (?, ?, 'event')").run(bookingId, String(text).slice(0, 1000)); } catch (e) { /* never block the action */ }
}
const EVENT_FIELDS = [['dme_date', 'Exam date'], ['dme_time', 'Exam time'], ['client_name', 'Client'], ['client_phone', 'Client phone'], ['client_email', 'Client email'], ['law_firm', 'Law firm'],
  ['attorney_name', 'Attorney'], ['requested_by', 'Contact'], ['requested_email', 'Contact email'], ['requested_phone', 'Contact mobile'], ['address', 'Address'], ['city', 'City'], ['state', 'State'], ['zip', 'ZIP'],
  ['doctor', 'Doctor'], ['exam_type', 'Type of exam'], ['language', 'Language'], ['fee', 'Fee'], ['demand_status', 'Demand letter'], ['response_status', 'Response letter'], ['invoice_number', 'Invoice number'],
  ['notes', 'Notes'], ['missing_info', 'Missing info'], ['nurse_notes', 'Instructions for the nurse']];
const EVENT_FLAGS = [['client_called', 'Prep call done'], ['summary_sent', 'Summary sent'], ['client_sms_ok', 'Client agreed to texts'], ['invoice_approved', 'Invoice approved'], ['report_received', 'Report received'],
  ['folder_sent', 'Folder sent'], ['marked_complete', 'Marked complete'], ['nurse_paid', 'Nurse paid']];
function eventValue(field, v) {
  if (v == null || v === '') return 'blank';
  if (field === 'dme_date') return prettyDate(v);
  if (field === 'dme_time') return prettyTime(v);
  const s = String(v).replace(/\s+/g, ' ');
  return s.length > 60 ? s.slice(0, 57) + '…' : s;
}
function logChanges(id, before, after, where = '') {
  const parts = [];
  for (const [k, label] of EVENT_FIELDS) {
    if (!(k in after)) continue;
    if (String(before[k] ?? '') !== String(after[k] ?? '')) parts.push(['notes', 'missing_info', 'nurse_notes'].includes(k) ? `${label} updated` : `${label}: ${eventValue(k, before[k])} → ${eventValue(k, after[k])}`);
  }
  for (const [k, label] of EVENT_FLAGS) {
    if (!(k in after)) continue;
    if (!!Number(before[k]) !== !!Number(after[k])) parts.push(`${label}: ${Number(after[k]) ? 'yes' : 'no'}`);
  }
  if ('cancelled' in after && !!Number(before.cancelled) !== !!Number(after.cancelled)) logEvent(id, Number(after.cancelled) ? 'Booking cancelled' : 'Booking restored (no longer cancelled)');
  if (parts.length) logEvent(id, `Details changed${where}: ${parts.join('; ')}`);
}

// Law firm logins are made by the office: a one-time temporary password, emailed from the office address.
function tempPassword() { const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789'; return Array.from(crypto.randomBytes(10), (x) => ABC[x % ABC.length]).join(''); }
function firmLoginEmail(u, firmName, pw, base) {
  return mailer.queueEmail({ to: u.email, kind: 'firm-login', subject: 'Your Nutris account login',
    text: `Hi ${String(u.name).split(' ')[0]},\n\nWe set up a Nutris account for you${firmName ? ` at ${firmName}` : ''}. Use it for your current and future exams:\n\n• Book a nurse in seconds, with no retyping\n• See every exam, its status and your nurse\n• Upload demand and response letters by dragging them in\n• Keep your full history in one place\n\nEmail: ${u.email}\nTemporary password: ${pw}\n\nSign in here:\n${base}/firm/login\n\nRight after you sign in you'll choose your own password. The temporary password works once and expires in 7 days.\n\nPrefer not to use the account? No problem. You can always email or call us and we'll enter everything for you.\n\nThank you for choosing Nutris\n1-833-WE-DO-DME’s · ${V.OFFICE_EMAIL}` });
}
// From a booking the office typed in: give the firm's contact a login so they can follow this exam and book future ones.
// Returns a short sentence for the office about what happened.
function makeLoginFromBooking(bookingId, base) {
  const b = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
  const email = String(b.requested_email || '').trim().toLowerCase();
  const name = String(b.requested_by || '').trim();
  if (!EMAIL_RE.test(email) || !name || !b.law_firm) return 'To create their login, fill in the law firm, Requested by and Requester email, then tick the box again.';
  let firm = b.firm_id ? db.prepare('SELECT * FROM firms WHERE id = ? AND is_general = 0').get(b.firm_id) : null;
  if (!firm) firm = db.prepare('SELECT * FROM firms WHERE lower(name) = lower(?) AND is_general = 0').get(b.law_firm);
  if (!firm) firm = db.prepare('SELECT * FROM firms WHERE id = ?').get(db.prepare('INSERT INTO firms (name, contact_name, email, token) VALUES (?, ?, ?, ?)').run(b.law_firm, name, email, db.newToken()).lastInsertRowid);
  db.prepare('UPDATE bookings SET firm_id = ? WHERE id = ? OR (firm_id IS NULL AND lower(requested_email) = ?)').run(firm.id, bookingId, email);
  if (db.prepare('SELECT 1 FROM firm_users WHERE email = ?').get(email)) return `${name} already has a Nutris login, so no new one was made. This exam now shows in their account.`;
  const pw = tempPassword();
  db.prepare("INSERT INTO firm_users (firm_id, name, email, firm_name, password_hash, status, must_change, temp_expires) VALUES (?, ?, ?, ?, ?, 'active', 1, ?)")
    .run(firm.id, name, email, firm.name, hashPassword(pw), new Date(Date.now() + 7 * 86400000).toISOString());
  firmLoginEmail({ name, email }, firm.name, pw, base);
  logEvent(bookingId, `Nutris account created for ${name} at ${firm.name}; login emailed to ${email}`);
  return `Nutris account created for ${name}. ${mailer.enabled() ? `Their login was emailed to ${email}.` : 'The login email is saved and sends once email is set up.'}`;
}

// Video library: plays an uploaded video, with byte ranges so the player can skip around.
function streamVideo(req, res, x) {
  const file = x && x.stored && path.join(db.DOCS_DIR, path.basename(x.stored));
  if (!file || !fs.existsSync(file)) return send(res, 404, V.notFound());
  const TYPES = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' };
  const size = fs.statSync(file).size;
  const head = { 'Content-Type': TYPES[fileExt(x.stored)] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=3600', 'Accept-Ranges': 'bytes' };
  const rg = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (rg && (rg[1] || rg[2])) {
    const start = rg[1] ? Number(rg[1]) : Math.max(0, size - Number(rg[2]));
    const end = rg[1] && rg[2] ? Math.min(Number(rg[2]), size - 1) : size - 1;
    if (start >= size || start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
    res.writeHead(206, { ...head, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...head, 'Content-Length': size });
  return fs.createReadStream(file).pipe(res);
}
const videosFor = (who) => db.prepare("SELECT * FROM videos WHERE audience IN ('both', ?) ORDER BY created_at DESC, id DESC").all(who);

function formBooking(f, files, { lawFirm, firmId, firmUserId = null }) {
  const b = cleanBooking({ ...f, demand_status: f.demand_status, response_status: f.response_status });
  if (lawFirm) b.law_firm = lawFirm;
  b.firm_id = firmId || null;
  b.source = 'form';
  b.date_received = today();
  b.client_called = 0; b.summary_sent = 0; b.cancelled = 0;
  const missing = !b.dme_date || !b.dme_time || !b.client_name || !b.address || !b.city || !b.zip || !b.state || !b.requested_by || !b.requested_email || !b.law_firm;
  if (missing) return { error: 'Please fill in every field marked with *. If you attached files, attach them again.' };
  if (b.dme_date < today()) return { error: 'The exam date is in the past. Please check the date.' };
  for (const k of ['demand', 'response']) {
    const file = files[`${k}_file`];
    if (file && file.data.length && (file.data.length > FIRM_FILE_MAX || !ALLOWED_EXT.has(fileExt(file.filename)))) return { error: 'One of the files is too large or not a supported type. Use PDF, Word or a photo, up to 15 MB each.' };
  }
  const has = (k) => files[`${k}_file`] && files[`${k}_file`].data.length;
  b.demand_status = has('demand') ? 'Received' : (b.demand_status === "Won't have it" ? b.demand_status : "Don't have it yet");
  b.response_status = has('response') ? 'Received' : (b.response_status === "Won't have it" ? b.response_status : "Don't have it yet");
  delete b.firm_user_id;
  b.client_sms_ok = 0; // only staff can record that the client agreed
  const twin = recentTwin(b, 15);
  if (twin) return { id: twin.id, b, dup: true };
  const id = insertBooking(b);
  if (f.sms_consent && b.requested_phone) db.prepare("UPDATE bookings SET requested_sms_at = datetime('now') WHERE id = ?").run(id);
  if (firmUserId) db.prepare('UPDATE bookings SET firm_user_id = ? WHERE id = ?').run(firmUserId, id);
  logEvent(id, `Request received from ${b.requested_by || 'the law firm'}${b.law_firm ? ` at ${b.law_firm}` : ''} (${firmUserId ? 'law firm account' : 'booking form'})`);
  for (const k of ['demand', 'response']) saveDoc(id, k, files[`${k}_file`], FIRM_FILE_MAX, 'firm');
  return { id, b };
}

// Confirmation email to the firm after a request (held in the outbox until email is set up).
function sendRequestEmail(req, id, b) {
  db.fillUploadTokens();
  const row = db.prepare('SELECT upload_token FROM bookings WHERE id = ?').get(id);
  const mail = FV.requestEmail({ ...b, upload_token: row && row.upload_token }, appUrl(req));
  mailer.queueEmail({ to: b.requested_email, subject: mail.subject, text: mail.text, kind: 'request-received', bookingId: id });
  // Tell the office inbox too, with the details and the files the firm attached. Replying goes straight to the requester.
  const where = [b.address, b.city, [b.state, b.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const docs = db.prepare("SELECT kind, filename, stored, size FROM documents WHERE booking_id = ? AND kind IN ('demand', 'response') ORDER BY id").all(id);
  const TYPES = { pdf: 'application/pdf', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', heic: 'image/heic', tif: 'image/tiff', tiff: 'image/tiff', txt: 'text/plain' };
  const attachments = []; let bytes = 0; const left = [];
  for (const d of docs) {
    if (bytes + d.size > 18 * 1024 * 1024) { left.push(d.filename); continue; } // keep the email under Gmail's size limit
    try { attachments.push({ filename: `${d.kind === 'demand' ? 'Demand' : 'Response'} - ${d.filename}`, data: fs.readFileSync(path.join(db.DOCS_DIR, d.stored)), type: TYPES[fileExt(d.filename)] }); bytes += d.size; } catch { left.push(d.filename); }
  }
  const filesLine = docs.length ? `Files attached: ${attachments.length ? attachments.map((a) => a.filename).join('; ') : 'none'}${left.length ? `\nToo large to attach, open them on the job: ${left.join('; ')}` : ''}` : 'Files attached: none sent with the request';
  mailer.queueEmail({ to: V.OFFICE_EMAIL, kind: 'new-request', bookingId: id, recipient: 'office', attachments, replyTo: b.requested_email || '',
    subject: `New DME request: ${b.client_name}, ${prettyDate(b.dme_date)} (${b.law_firm || 'law firm'})`,
    text: `A new request came in through the Nutris app.\n\nJob: #${id}\nLaw firm: ${b.law_firm || ''}\nRequested by: ${b.requested_by || ''}\nEmail: ${b.requested_email || ''}${b.requested_phone ? `\nPhone: ${b.requested_phone}` : ''}\nClient: ${b.client_name}${b.client_phone ? `, ${b.client_phone}` : ''}${b.language ? `\nLanguage: ${b.language}` : ''}\nExam: ${prettyDate(b.dme_date)}${b.dme_time ? ' at ' + prettyTime(b.dme_time) : ''}\nLocation: ${where}${b.doctor ? `\nDoctor: ${b.doctor}` : ''}\nDemand letter: ${b.demand_status || ''}\nResponse letter: ${b.response_status || ''}${b.notes ? `\nNotes from the firm: ${b.notes}` : ''}\n${filesLine}\n\nOpen the job to assign a nurse:\n\n${appUrl(req)}/bookings/${id}\n\nReplying to this email goes to ${b.requested_email || 'the requester'}.\n\nThank you,\nNutris app` });
  // And put it in the office's Messages inbox in the app, as an unread message from the law firm.
  db.prepare("INSERT INTO exam_notes (booking_id, nurse_id, author, body, party) VALUES (?, NULL, 'firm', ?, 'firm')")
    .run(id, `New request from ${b.requested_by || 'the law firm'}: ${b.client_name}, ${prettyDate(b.dme_date)}${b.dme_time ? ' at ' + prettyTime(b.dme_time) : ''}, ${where || 'location to come'}.${docs.length ? ` ${docs.length} file${docs.length === 1 ? '' : 's'} attached.` : ' No letters attached yet.'}${b.language ? ` Language: ${b.language}.` : ''}${b.notes ? ` Note: ${b.notes}` : ''}`);
  live.emit({ t: 'msg', b: id, from: b.law_firm || b.requested_by || 'a law firm', about: b.client_name || '', at: 'activity' });
}

// Office card listing new firm and nurse accounts waiting for approval.
function accountsHtml(back = 'firms') {
  const firmUsers = db.prepare("SELECT * FROM firm_users WHERE status = 'pending' ORDER BY created_at").all();
  const nurseSignups = db.prepare("SELECT * FROM nurse_signups WHERE status = 'pending' ORDER BY created_at").all();
  if (!firmUsers.length && !nurseSignups.length) return '';
  const firms = db.prepare('SELECT id, name, email FROM firms WHERE is_general = 0 ORDER BY name').all();
  const nurses = db.prepare('SELECT id, name, state, email, password_hash FROM nurses WHERE active = 1 ORDER BY name').all();
  return FV.accountsCard(firmUsers, firms, nurseSignups, nurses).replace(/<\/form>/g, `<input type="hidden" name="back" value="${back}"></form>`);
}

// Limit on address look-ups from people who are not signed in (120 an hour per connection).
const addrHits = new Map();
function addrTooMany(ip) {
  const now = Date.now();
  const list = (addrHits.get(ip) || []).filter((t) => now - t < 3600000);
  list.push(now); addrHits.set(ip, list);
  if (addrHits.size > 5000) addrHits.clear();
  return list.length > 120;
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
  ['icon-maskable-512.png', 'image/png'], ['favicon-32.png', 'image/png'], ['favicon-96.png', 'image/png'], ['manifest.webmanifest', 'application/manifest+json'], ['grid.js', 'text/javascript; charset=utf-8'], ['addr.js', 'text/javascript; charset=utf-8'], ['learn.js', 'text/javascript; charset=utf-8']]) {
  STATIC['/' + file] = { body: fs.readFileSync(path.join(__dirname, 'public', file)), type };
}
STATIC['/favicon.ico'] = STATIC['/favicon-32.png'];
STATIC['/apple-touch-icon-precomposed.png'] = STATIC['/apple-touch-icon.png'];

// ---------- sessions (signed cookie) ----------
function sign(v) { return crypto.createHmac('sha256', SECRET).update(v).digest('hex'); }
// Cookie = role.nurseId.version.expiry.signature. Role "s" is office staff, "n" is a nurse.
function makeSession(role = 's', nurseId = 0, ver = 0) {
  const payload = `${role}.${nurseId}.${ver}.${Date.now() + SESSION_DAYS * 86400000}`;
  return `${payload}.${sign(payload)}`;
}
function readSession(tok) {
  if (!tok) return null;
  const parts = tok.split('.');
  if (parts.length !== 5) return null;
  const payload = parts.slice(0, 4).join('.');
  const good = sign(payload);
  if (parts[4].length !== good.length || !crypto.timingSafeEqual(Buffer.from(parts[4]), Buffer.from(good))) return null;
  if (Number(parts[3]) < Date.now()) return null;
  return { role: parts[0], nurseId: Number(parts[1]), ver: Number(parts[2]) };
}
function sessionCookie(value) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `ns=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure}`;
}

// Nurse passwords: scrypt with a random salt.
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return `${salt}:${crypto.scryptSync(String(pw), salt, 64).toString('hex')}`;
}
function checkPassword(pw, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const a = crypto.scryptSync(String(pw), salt, 64);
  const b = Buffer.from(hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const sha = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');

// Slow down password guessing: 10 failed tries per address or email per 15 minutes.
const fails = new Map();
function tooManyFails(keys) {
  const now = Date.now();
  return keys.some((k) => (fails.get(k) || []).filter((t) => now - t < 900000).length >= 10);
}
function noteFail(keys) {
  const now = Date.now();
  keys.forEach((k) => fails.set(k, [...(fails.get(k) || []).filter((t) => now - t < 900000), now]));
  if (fails.size > 5000) fails.clear();
}

function passwordOk(p) {
  if (!PASSWORD) return false;
  const a = crypto.createHash('sha256').update(String(p)).digest();
  const b = crypto.createHash('sha256').update(PASSWORD).digest();
  return crypto.timingSafeEqual(a, b);
}

// ---------- responses ----------
function send(res, status, html, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'same-origin', ...headers });
  res.end(html);
}
function redirect(res, to, headers = {}) {
  res.writeHead(303, { Location: to, ...headers });
  res.end();
}

// ---------- data helpers ----------
const BOOKING_SELECT = `SELECT b.*, n.name AS nurse_name, (n.password_hash IS NOT NULL) AS nurse_on_app, (SELECT COUNT(DISTINCT d.kind) FROM documents d WHERE d.booking_id = b.id AND d.kind IN ('summary', 'audio')) AS report_files FROM bookings b LEFT JOIN nurses n ON n.id = b.nurse_id`;
const NOTE_SELECT = `SELECT x.*, b.client_name, b.dme_date, b.law_firm, n.name AS nurse_name FROM exam_notes x JOIN bookings b ON b.id = x.booking_id LEFT JOIN nurses n ON n.id = x.nurse_id`;

function cleanBooking(f) {
  f = withNames(f);
  const state = STATES.includes(f.state) ? f.state : null;
  const doc = (v) => (DOC_STATUSES.includes(v) ? v : "Don't have it");
  return {
    dme_date: /^\d{4}-\d{2}-\d{2}$/.test(f.dme_date || '') ? f.dme_date : null,
    dme_time: f.dme_time || null,
    law_firm: f.law_firm?.trim() || null,
    requested_by: f.requested_by?.trim() || null,
    requested_email: EMAIL_RE.test((f.requested_email || '').trim()) ? f.requested_email.trim() : null,
    // Forms ask for first and last name in separate boxes; they are stored together as one name.
    client_name: [f.client_first, f.client_last].map((x) => String(x || '').trim()).filter(Boolean).join(' ') || f.client_name?.trim() || null,
    client_phone: f.client_phone?.trim() || null,
    address: f.address?.trim() || null,
    city: f.city?.trim() || null,
    zip: String(f.zip || '').replace(/[^0-9A-Za-z -]/g, '').trim().slice(0, 10) || null,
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
    fee: (f.extras_form ? (fees.readFeeText(f.fee).base ? String(fees.readFeeText(f.fee).base) : f.fee?.trim()) : f.fee?.trim()) || null,
    extra_fees: f.extras_form ? JSON.stringify([...fees.fromForm(f), ...fees.readFeeText(f.fee).extras]) : null,
    missing_info: f.missing_info?.trim() || null,
    invoice_approved: f.invoice_approved ? 1 : 0,
    report_received: f.report_received ? 1 : 0,
    invoice_number: f.invoice_number?.trim() || null,
    client_email: EMAIL_RE.test((f.client_email || '').trim()) ? f.client_email.trim() : null,
    requested_phone: f.requested_phone?.trim() || null,
    exam_type: f.exam_type?.trim() || null,
    attorney_name: f.attorney_name?.trim() || null,
    client_sms_ok: f.client_sms_ok ? 1 : 0,
    nurse_notes: f.nurse_notes?.trim() || null,
    folder_sent: f.folder_sent ? 1 : 0,
    marked_complete: f.marked_complete ? 1 : 0,
    nurse_paid: f.nurse_paid ? 1 : 0,
  };
}

function cleanNurse(f) {
  f = withNames(f);
  const int = (v, d) => (v === '' || v === undefined || Number.isNaN(parseInt(v, 10)) ? d : parseInt(v, 10));
  return {
    name: f.name?.trim() || null,
    phone: f.phone?.trim() || null,
    email: EMAIL_RE.test((f.email || '').trim()) ? f.email.trim().toLowerCase() : null,
    state: STATES.includes(f.state) ? f.state : null,
    city: f.city?.trim() || null,
    zip: /^\d{5}/.test(String(f.zip || '').trim()) ? String(f.zip).trim().slice(0, 5) : null,
    priority: int(f.priority, 99),
    weekly_promise: int(f.weekly_promise, 0),
    radius_miles: int(f.radius_miles, null),
    active: f.active ? 1 : 0,
    notes: f.notes?.trim() || null,
  };
}

// Nurses for a booking's state in dispatch order:
// anyone below their promised appointments for the month first, then by priority.
// (The column is still called weekly_promise in the database; it now holds the number promised per month.)
function candidates(b) {
  const ws = `${b.dme_date.slice(0, 7)}-01`, we = `${b.dme_date.slice(0, 7)}-31`; // the calendar month of the exam
  return db.prepare(`
    SELECT n.*, (SELECT COUNT(*) FROM bookings x WHERE x.nurse_id = n.id AND x.cancelled = 0
                 AND x.dme_date BETWEEN ? AND ?) AS month_count
    FROM nurses n WHERE n.active = 1 AND n.state = ?`).all(ws, we, b.state)
    .map((n) => {
      const away = db.prepare('SELECT * FROM time_off WHERE nurse_id = ? AND start_date <= ? AND end_date >= ? ORDER BY end_date DESC').get(n.id, b.dme_date, b.dme_date);
      const sameDay = db.prepare('SELECT dme_time, city FROM bookings WHERE nurse_id = ? AND dme_date = ? AND cancelled = 0 AND id != ? ORDER BY dme_time').all(n.id, b.dme_date, b.id);
      return { ...n, away, sameDay, week_count: n.month_count, owed: n.weekly_promise > 0 && n.month_count < n.weekly_promise ? 1 : 0 };
    })
    // Away nurses last; then anyone owed appointments this month; then the state's priority order.
    .sort((a, c) => (a.away ? 1 : 0) - (c.away ? 1 : 0) || c.owed - a.owed || a.priority - c.priority || a.name.localeCompare(c.name));
}

const BOOKING_COLS = ['dme_date', 'dme_time', 'law_firm', 'requested_by', 'requested_email', 'client_name', 'client_phone', 'address', 'city', 'state', 'doctor',
  'demand_status', 'response_status', 'client_called', 'summary_sent', 'cancelled', 'notes', 'firm_id', 'source',
  'date_received', 'language', 'fee', 'missing_info', 'invoice_approved', 'report_received', 'invoice_number', 'nurse_id', 'client_email', 'nurse_notes', 'folder_sent', 'marked_complete', 'nurse_paid', 'requested_phone', 'client_sms_ok', 'exam_type', 'attorney_name', 'zip', 'extra_fees'];
// The same request arriving twice within a few minutes (a double click, or the thank-you page refreshed) is one job, not two.
function recentTwin(b, minutes) {
  if (!b.client_name || !b.dme_date) return null;
  return db.prepare(`SELECT id FROM bookings WHERE cancelled = 0 AND lower(client_name) = lower(?) AND dme_date = ? AND COALESCE(dme_time, '') = ? AND lower(COALESCE(law_firm, '')) = lower(?)
    AND created_at >= datetime('now', ?) ORDER BY id DESC LIMIT 1`).get(b.client_name, b.dme_date, b.dme_time || '', b.law_firm || '', `-${minutes} minutes`) || null;
}

function insertBooking(b) {
  const row = Object.fromEntries(BOOKING_COLS.map((c) => [c, b[c] ?? null]));
  row.source = b.source || 'staff';
  const newId = db.prepare(`INSERT INTO bookings (${BOOKING_COLS.join(', ')}) VALUES (${BOOKING_COLS.map((c) => ':' + c).join(', ')})`).run(row).lastInsertRowid;
  db.fillUploadTokens();
  return newId;
}

// Forms send a person's name as two boxes (name_first, name_last). Put them back together as the one stored name.
function withNames(f) {
  const out = { ...f };
  for (const k of Object.keys(f)) {
    const m = /^(.+)_first$/.exec(k);
    if (!m || m[1] === 'client') continue;
    const full = [f[k], f[`${m[1]}_last`]].map((x) => String(x || '').trim()).filter(Boolean).join(' ');
    if (full || f[m[1]] === undefined) out[m[1]] = full;
  }
  return out;
}

function cleanFirm(f) {
  f = withNames(f);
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
  V.setUnread(0);
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const m = req.method;

  if (p === '/style.css') { res.writeHead(200, { 'Content-Type': 'text/css', 'Cache-Control': 'public, max-age=3600' }); return res.end(CSS); }
  if (STATIC[p]) { res.writeHead(200, { 'Content-Type': STATIC[p].type, 'Cache-Control': 'public, max-age=86400' }); return res.end(STATIC[p].body); }
  if (p === '/healthz') { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }

  // A nurse answers a job offer from the link in her email or text. Looking at the page changes nothing; only pressing a button does.
  const om = p.match(/^\/o\/([a-f0-9]{32})$/);
  if (om) {
    const offer = offers.byToken(om[1]);
    if (!offer) return send(res, 404, NV.offerPage(null, null, null, { state: 'gone' }));
    const ob = db.prepare('SELECT * FROM bookings WHERE id = ?').get(offer.booking_id);
    const on = db.prepare('SELECT * FROM nurses WHERE id = ?').get(offer.nurse_id);
    if (m === 'POST') {
      const f = await readBody(req);
      const r = offers.answer(offer, f.a === 'yes', f.reason, appUrl(req));
      return send(res, 200, NV.offerPage(offers.byToken(om[1]), r.b || ob, r.n || on, r, offers.facts(r.b || ob, r.n || on, offer.miles)));
    }
    const state = !ob || !on ? 'gone' : offer.status === 'yes' ? 'yours' : offer.status === 'no' ? 'declined' : offer.status !== 'asked' || ob.cancelled || ob.nurse_id ? 'closed' : 'open';
    return send(res, 200, NV.offerPage(offer, ob, on, { state }, ob && on ? offers.facts(ob, on, offer.miles) : []));
  }

  // Smart address box. Past job addresses are for the office only; Google's address search is for everyone filling in a form.
  if ((p === '/addr/suggest' || p === '/addr/place') && m === 'GET') {
    const out = (o) => { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); return res.end(JSON.stringify(o)); };
    const sess0 = readSession(parseCookies(req).ns);
    const office = !!(sess0 && sess0.role === 's');
    const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    if (!sess0 && addrTooMany(ip)) return out({ items: [] });
    const tok = /^[a-f0-9]{32}$/.test(url.searchParams.get('s') || '') ? url.searchParams.get('s') : '';
    try {
      if (p === '/addr/place') return out((await addr.place(url.searchParams.get('id'), tok)) || {});
      const q = String(url.searchParams.get('q') || '').slice(0, 200);
      const mine = office ? addr.past(q) : [];
      let g = [];
      try { g = await addr.google(q, tok); } catch (e) { console.error('Address search:', e.message); }
      const seen = new Set(mine.map((x) => x.main.toLowerCase().replace(/[^a-z0-9]/g, '')));
      return out({ items: [...mine, ...g.filter((x) => !seen.has(x.main.toLowerCase().replace(/[^a-z0-9]/g, '')))].slice(0, 8), google: addr.googleOn() });
    } catch (e) { console.error('Address box:', e.message); return out({ items: [] }); }
  }

  if (p === '/login' && m === 'GET') return send(res, 200, V.loginPage(PASSWORD ? '' : 'APP_PASSWORD is not set on the server.'));
  if (p === '/login' && m === 'POST') {
    const f = await readBody(req);
    const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    if (tooManyFails(['staff:' + ip])) return send(res, 429, V.loginPage('Too many tries. Wait 15 minutes and try again.'));
    if (!passwordOk(f.password)) { noteFail(['staff:' + ip]); return send(res, 401, V.loginPage('Wrong password.')); }
    return redirect(res, '/', { 'Set-Cookie': sessionCookie(makeSession('s')) });
  }
  if (p === '/logout') return redirect(res, '/', { 'Set-Cookie': 'ns=; HttpOnly; Path=/; Max-Age=0' });

  // Public booking form for law firms (no login; each firm has its own link).
  let mm;
  if ((mm = p.match(/^\/r\/([A-Za-z0-9_-]{8,40})$/))) {
    const firm = db.prepare('SELECT * FROM firms WHERE token = ? AND active = 1').get(mm[1]);
    if (!firm) return send(res, 404, V.requestGone());
    if (m === 'GET') return send(res, 200, V.requestPage(firm));
    if (m === 'POST') {
      const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
      if (tooMany(ip)) return send(res, 429, V.requestPage(firm, {}, 'Too many requests from this connection. Please call 1-833-WE-DO-DME’s.'));
      let parsed;
      try { parsed = parseMultipart(await readRaw(req, 2 * FIRM_FILE_MAX + 2 * MB), req.headers['content-type']); }
      catch (e) { return send(res, 413, V.requestPage(firm, {}, 'Those files are too large. Each file can be up to 15 MB.')); }
      const f = parsed.fields;
      if (f.website) return send(res, 200, V.requestThanks(firm, { client_name: f.client_name || [f.client_first, f.client_last].filter(Boolean).join(' '), dme_date: '' })); // bots fill the hidden field
      const r = formBooking(f, parsed.files, { lawFirm: firm.is_general ? '' : firm.name, firmId: firm.is_general ? null : firm.id });
      if (r.error) return send(res, 400, V.requestPage(firm, f, r.error));
      const b = r.b;
      if (!r.dup) sendRequestEmail(req, r.id, b);
      return send(res, 200, V.requestThanks(firm, b));
    }
  }

  // ---------- law firm accounts (public part) ----------
  const clientIp = () => (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  if (p === '/firm/login' && m === 'GET') return send(res, 200, FV.firmLoginPage('', url.searchParams.get('email') || ''));
  if (p === '/firm/login' && m === 'POST') {
    const f = await readBody(req);
    const email = String(f.email || '').trim().toLowerCase();
    const keys = ['firm:' + clientIp(), 'email:' + email];
    if (tooManyFails(keys)) return send(res, 429, FV.firmLoginPage('Too many tries. Wait 15 minutes, or call 1-833-WE-DO-DME’s.', email));
    const u = db.prepare("SELECT * FROM firm_users WHERE email = ? AND status IN ('pending', 'active')").get(email);
    if (!u || !checkPassword(f.password, u.password_hash)) { noteFail(keys); return send(res, 401, FV.firmLoginPage('That email and password do not match.', email)); }
    if (u.must_change && u.temp_expires && u.temp_expires < new Date().toISOString()) return send(res, 401, FV.firmLoginPage('That temporary password has expired. Ask the Nutris office for a new one: 1-833-WE-DO-DME’s.', email));
    db.prepare("UPDATE firm_users SET last_login = datetime('now') WHERE id = ?").run(u.id);
    return redirect(res, u.must_change ? '/firm/password' : '/firm', { 'Set-Cookie': sessionCookie(makeSession('f', u.id, u.session_version)) });
  }
  // Law firms no longer sign themselves up: the office makes every account.
  if (p === '/firm/signup') return redirect(res, '/firm/login');
  // Private "add documents" link from reminder emails: /u/<token>. No sign-in; upload only.
  if ((mm = p.match(/^\/u\/([a-f0-9]{32})$/))) {
    const b = db.prepare('SELECT * FROM bookings WHERE upload_token = ?').get(mm[1]);
    if (!b || b.cancelled || b.dme_date < addDays(today(), -30)) return send(res, b ? 410 : 404, FV.addDocsGone());
    const have = () => { const h = { demand: 0, response: 0, other: 0 }; db.prepare("SELECT kind, COUNT(*) c FROM documents WHERE booking_id = ? AND kind IN ('demand', 'response', 'other') AND uploaded_by = 'firm' GROUP BY kind").all(b.id).forEach((r) => { h[r.kind] = r.c; });
      if (b.demand_status === 'Received') h.demand = h.demand || 1; if (b.response_status === 'Received') h.response = h.response || 1; return h; };
    if (m === 'GET') return send(res, 200, FV.addDocsPage(b, have(), url.searchParams.get('msg') || ''), { 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store' });
    if (m === 'POST') {
      const json = (o, code = 200) => send(res, code, JSON.stringify(o), { 'Content-Type': 'application/json; charset=utf-8' });
      let parsed;
      try { parsed = parseMultipart(await readRaw(req, 3 * FIRM_FILE_MAX + MB), req.headers['content-type']); }
      catch (e) { return json({ error: 'That file is too large. Files can be up to 15 MB each.' }, 413); }
      const ajax = parsed.fields.ajax === '1';
      const DOC_EXT = ['pdf', 'doc', 'docx', 'jpg', 'jpeg', 'png', 'heic', 'tif', 'tiff', 'txt'];
      const got = [];
      const take = (kind, file) => {
        if (!file || !file.data.length) return;
        if (!DOC_EXT.includes(fileExt(file.filename))) return;
        const saved = saveDoc(b.id, kind, file, FIRM_FILE_MAX, 'firm');
        if (!saved) return;
        if (kind === 'demand') db.prepare("UPDATE bookings SET demand_status = 'Received' WHERE id = ?").run(b.id);
        if (kind === 'response') db.prepare("UPDATE bookings SET response_status = 'Received' WHERE id = ?").run(b.id);
        got.push(saved);
      };
      if (ajax) take(['demand', 'response', 'other'].includes(parsed.fields.kind) ? parsed.fields.kind : 'other', parsed.files.file);
      else for (const k of ['demand', 'response', 'other']) take(k, parsed.files[`${k}_file`]);
      if (got.length) logEvent(b.id, `Law firm added ${got.length > 1 ? 'documents' : 'a document'} from the email link: ${got.join(', ')}`);
      if (ajax) return got.length ? json({ ok: true, name: got[0] }) : json({ error: 'That file could not be added. Use a PDF, Word file or photo, up to 15 MB.' }, 400);
      return redirect(res, `/u/${mm[1]}?msg=${encodeURIComponent(got.length ? `Received: ${got.join(', ')}. Thank you.` : 'No file was added. Use a PDF, Word file or photo, up to 15 MB.')}`);
    }
  }
  // Twilio calls this when someone replies to a Nutris text. STOP turns texts off for that number;
  // every reply is forwarded to the office inbox so nothing is missed.
  if (p === '/twilio/inbound' && m === 'POST') {
    const f = await readBody(req);
    if (!mailer.twilioSignatureOk(appUrl(req) + req.url, f, req.headers['x-twilio-signature'])) return send(res, 403, 'Forbidden', { 'Content-Type': 'text/plain' });
    const from = String(f.From || '');
    const last10 = from.replace(/\D/g, '').slice(-10);
    const word = String(f.Body || '').trim().toUpperCase();
    const like = (col) => `substr(replace(replace(replace(replace(replace(${col}, '-', ''), ' ', ''), '(', ''), ')', ''), '+', ''), -10) = ?`;
    let who = '';
    if (last10.length === 10) {
      const n = db.prepare(`SELECT name FROM nurses WHERE ${like('phone')}`).get(last10);
      const c = db.prepare(`SELECT client_name, law_firm FROM bookings WHERE ${like('client_phone')} ORDER BY dme_date DESC`).get(last10);
      const r = db.prepare(`SELECT requested_by, law_firm FROM bookings WHERE ${like('requested_phone')} ORDER BY dme_date DESC`).get(last10);
      who = n ? `nurse ${n.name}` : c ? `client ${c.client_name} (${c.law_firm || ''})` : r ? `${r.requested_by || 'contact'} at ${r.law_firm || ''}` : '';
      if (['STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT', 'REVOKE', 'OPTOUT'].includes(word)) {
        db.prepare(`UPDATE nurses SET sms_consent_at = NULL WHERE ${like('phone')}`).run(last10);
        db.prepare(`UPDATE bookings SET client_sms_ok = 0 WHERE ${like('client_phone')}`).run(last10);
        db.prepare(`UPDATE bookings SET requested_sms_at = NULL WHERE ${like('requested_phone')}`).run(last10);
      }
    }
    mailer.queueEmail({ to: V.OFFICE_EMAIL, kind: 'text-reply', subject: `Text reply from ${who || from}`,
      text: `${who ? who + ' ' : ''}(${from}) replied to a Nutris text:\n\n${String(f.Body || '').slice(0, 1600)}\n\nReplies to the app's text number are not seen by anyone unless forwarded here. Call or text them back from the office line.` });
    return send(res, 200, '<?xml version="1.0" encoding="UTF-8"?><Response></Response>', { 'Content-Type': 'text/xml' });
  }
  if (p === '/help/ask' && m === 'POST') {
    const ip = clientIp();
    const now = Date.now();
    const hits = (HELP_HITS.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
    if (hits.length >= 30) return send(res, 429, JSON.stringify({ answer: 'Too many questions in a short time. Please try again in a few minutes, or call 1-833-WE-DO-DME’s.' }), { 'Content-Type': 'application/json; charset=utf-8' });
    hits.push(now); HELP_HITS.set(ip, hits);
    let j = {};
    try { j = JSON.parse((await readRaw(req, 20000)).toString('utf8') || '{}'); } catch (e) { j = {}; }
    const hs = readSession(parseCookies(req).ns);
    const aud = hs && hs.role === 's' ? 'office' : hs && hs.role === 'n' ? 'nurse' : ['firm', 'public'].includes(j.aud) ? j.aud : 'public';
    const q = String(j.q || '').slice(0, 400);
    if (!q.trim()) return send(res, 400, JSON.stringify({ answer: 'Type a question.' }), { 'Content-Type': 'application/json; charset=utf-8' });
    const out = await require('./lib/help').answer(aud, q, Array.isArray(j.history) ? j.history.slice(-6) : []);
    return send(res, 200, JSON.stringify(out), { 'Content-Type': 'application/json; charset=utf-8' });
  }
  if (p === '/privacy' && m === 'GET') return send(res, 200, require('./lib/legal').privacyPage(V.CSS_VERSION, V.OFFICE_EMAIL));
  if (p === '/text-alerts' && m === 'GET') return send(res, 200, require('./lib/legal').textAlertsPage(V.CSS_VERSION, V.OFFICE_EMAIL));
  if (p === '/terms' && m === 'GET') return send(res, 200, require('./lib/legal').termsPage(V.CSS_VERSION, V.OFFICE_EMAIL));
  // Nurses don't sign themselves up: the office creates their login with a temporary password.
  if (p === '/nurse/signup') return redirect(res, '/nurse/login');
  if (p === '/nurse/signup-disabled' && m === 'POST') {
    const f = await readBody(req);
    if (f.website) return send(res, 200, FV.signupDone('nurse'));
    if (tooMany(clientIp())) return send(res, 429, FV.nurseSignupPage(f, 'Too many tries from this connection. Please call 1-833-WE-DO-DME’s.'));
    const v = { name: String(f.name || '').trim().slice(0, 120), email: String(f.email || '').trim().toLowerCase().slice(0, 200), phone: String(f.phone || '').trim().slice(0, 40), state: STATES.includes(f.state) ? f.state : '' };
    if (!v.name || !EMAIL_RE.test(v.email) || !v.phone || !v.state) return send(res, 400, FV.nurseSignupPage(v, 'Please fill in every field.'));
    if (String(f.password || '').length < 8) return send(res, 400, FV.nurseSignupPage(v, 'Use a password of at least 8 characters.'));
    if (f.password !== f.password2) return send(res, 400, FV.nurseSignupPage(v, 'The two passwords do not match.'));
    if (db.prepare('SELECT 1 FROM nurses WHERE lower(email) = ? AND password_hash IS NOT NULL').get(v.email)) return send(res, 400, FV.nurseSignupPage(v, 'You already have an account. Sign in instead.'));
    db.prepare("DELETE FROM nurse_signups WHERE email = ? AND status = 'pending'").run(v.email);
    db.prepare('INSERT INTO nurse_signups (name, email, phone, state, password_hash, sms_consent) VALUES (?, ?, ?, ?, ?, ?)').run(v.name, v.email, v.phone, v.state, hashPassword(f.password), f.sms_consent ? 1 : 0);
    return send(res, 200, FV.signupDone('nurse'));
  }

  // ---------- nurse accounts ----------
  if (p === '/nurse/login' && m === 'GET') return send(res, 200, NV.loginPage(''));
  if (p === '/nurse/login' && m === 'POST') {
    const f = await readBody(req);
    const email = String(f.email || '').trim().toLowerCase();
    const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    const keys = ['nurse:' + ip, 'email:' + email];
    if (tooManyFails(keys)) return send(res, 429, NV.loginPage('Too many tries. Wait 15 minutes, or call the office for a new link.', email));
    const n = db.prepare('SELECT * FROM nurses WHERE lower(email) = ? AND active = 1 AND password_hash IS NOT NULL').get(email);
    if (!n) {
      const pend = db.prepare("SELECT * FROM nurse_signups WHERE email = ? AND status = 'pending' ORDER BY id DESC").get(email);
      if (pend && checkPassword(f.password, pend.password_hash)) return send(res, 200, FV.nursePending());
    }
    if (!n || !checkPassword(f.password, n.password_hash)) { noteFail(keys); return send(res, 401, NV.loginPage('That email and password do not match.', email)); }
    if (n.must_change && n.temp_expires && n.temp_expires < new Date().toISOString()) return send(res, 401, NV.loginPage('That temporary password has expired. Ask the Nutris office for a new one: 1-833-WE-DO-DME’s.', email));
    db.prepare("UPDATE nurses SET last_login = datetime('now') WHERE id = ?").run(n.id);
    return redirect(res, n.must_change ? '/nurse/password' : '/nurse', { 'Set-Cookie': sessionCookie(makeSession('n', n.id, n.session_version)) });
  }
  if ((mm = p.match(/^\/nurse\/invite\/([A-Za-z0-9_-]{20,64})$/))) {
    const n = db.prepare("SELECT * FROM nurses WHERE invite_token = ? AND invite_expires > ? AND active = 1").get(sha(mm[1]), new Date().toISOString());
    if (!n) return send(res, 404, NV.linkExpired());
    if (m === 'GET') return send(res, 200, NV.invitePage(n));
    if (m === 'POST') {
      const f = await readBody(req);
      if (String(f.password || '').length < 8) return send(res, 400, NV.invitePage(n, 'Use at least 8 characters.'));
      if (f.password !== f.password2) return send(res, 400, NV.invitePage(n, 'The two passwords do not match.'));
      const ver = n.session_version + 1;
      db.prepare("UPDATE nurses SET password_hash = ?, invite_token = NULL, invite_expires = NULL, session_version = ?, last_login = datetime('now') WHERE id = ?").run(hashPassword(f.password), ver, n.id);
      return redirect(res, `/nurse?msg=${encodeURIComponent('Password saved. Tip: add this page to your home screen.')}`, { 'Set-Cookie': sessionCookie(makeSession('n', n.id, ver)) });
    }
  }

  const sess = readSession(parseCookies(req).ns);
  // Front page for anyone not signed in: stats, booking form, a word from the owner.
  if (p === '/' && m === 'GET' && !sess) {
    const g = db.prepare('SELECT token FROM firms WHERE is_general = 1 AND active = 1 ORDER BY id LIMIT 1').get();
    return send(res, 200, require('./lib/landing').landingPage({ token: g ? g.token : '', cssVersion: V.CSS_VERSION, officeEmail: V.OFFICE_EMAIL }));
  }
  const isNurseArea = p === '/nurse' || p.startsWith('/nurse/');
  if (!sess) return redirect(res, isNurseArea ? '/nurse/login' : (p === '/firm' || p.startsWith('/firm/')) ? '/firm/login' : '/login');

  // Signed-in law firm: only their firm's bookings (or, until approved, the ones they booked themselves).
  if (sess.role === 'f') {
    const user = db.prepare("SELECT * FROM firm_users WHERE id = ? AND status IN ('pending', 'active')").get(sess.nurseId);
    if (!user || user.session_version !== sess.ver) return redirect(res, '/firm/login', { 'Set-Cookie': 'ns=; HttpOnly; Path=/; Max-Age=0' });
    // First sign-in with a temporary password: they must choose their own before anything else.
    if (user.must_change || p === '/firm/password') {
      if (p !== '/firm/password') return redirect(res, '/firm/password');
      if (m === 'GET') return send(res, 200, FV.firmPasswordPage(user));
      if (m === 'POST') {
        const f = await readBody(req);
        const pw = String(f.password || '');
        if (pw.length < 8) return send(res, 400, FV.firmPasswordPage(user, 'Use at least 8 characters.'));
        if (pw !== f.password2) return send(res, 400, FV.firmPasswordPage(user, 'The two passwords do not match.'));
        if (checkPassword(pw, user.password_hash)) return send(res, 400, FV.firmPasswordPage(user, 'Choose a new password, not the temporary one.'));
        db.prepare('UPDATE firm_users SET password_hash = ?, must_change = 0, temp_expires = NULL, session_version = session_version + 1 WHERE id = ?').run(hashPassword(pw), user.id);
        return redirect(res, `/firm?msg=${encodeURIComponent('Password saved. Welcome to your Nutris account.')}`, { 'Set-Cookie': sessionCookie(makeSession('f', user.id, user.session_version + 1)) });
      }
    }
    const firm = user.status === 'active' && user.firm_id ? db.prepare('SELECT * FROM firms WHERE id = ?').get(user.firm_id) : null;
    const scope = firm ? ['(b.firm_id = ? OR b.firm_user_id = ?)', [firm.id, user.id]] : ['b.firm_user_id = ?', [user.id]];
    const fmsg = url.searchParams.get('msg') || '';
    const td = today();
    const getBooking = (id) => db.prepare(`${BOOKING_SELECT} WHERE b.id = ? AND ${scope[0]}`).get(id, ...scope[1]);
    const firmNew = () => FV.setFirmNew(db.prepare(`SELECT x.booking_id, b.client_name, b.dme_date FROM exam_notes x JOIN bookings b ON b.id = x.booking_id
      WHERE ${scope[0]} AND x.party = 'firm' AND x.author = 'office' AND x.seen_at IS NULL GROUP BY x.booking_id ORDER BY MAX(x.created_at) DESC LIMIT 5`).all(...scope[1]));
    firmNew();
    if (p === '/firm' && m === 'GET') {
      const up = db.prepare(`${BOOKING_SELECT} WHERE ${scope[0]} AND b.dme_date >= ? ORDER BY b.dme_date, b.dme_time`).all(...scope[1], td);
      const past = db.prepare(`${BOOKING_SELECT} WHERE ${scope[0]} AND b.dme_date < ? ORDER BY b.dme_date DESC, b.dme_time DESC LIMIT 500`).all(...scope[1], td);
      return send(res, 200, FV.firmHome(user, firm, up, past, fmsg));
    }
    if (p.startsWith('/firm/videos') && user.status !== 'active') return redirect(res, '/firm');
    if (p === '/firm/videos' && m === 'GET') return send(res, 200, FV.firmVideosPage(user, videosFor('firm')));
    if ((mm = p.match(/^\/firm\/videos\/file\/(\d+)$/)) && m === 'GET') return streamVideo(req, res, db.prepare("SELECT * FROM videos WHERE id = ? AND audience IN ('both', 'firm')").get(Number(mm[1])));
    if (p === '/firm/book' && m === 'GET') return send(res, 200, FV.firmBookPage(user, firm));
    if (p === '/firm/book' && m === 'POST') {
      let parsed;
      try { parsed = parseMultipart(await readRaw(req, 2 * FIRM_FILE_MAX + 2 * MB), req.headers['content-type']); }
      catch (e) { return send(res, 413, FV.firmBookPage(user, firm, {}, 'Those files are too large. Each file can be up to 15 MB.')); }
      const f = { ...parsed.fields, requested_by: user.name, requested_email: user.email, requested_phone: parsed.fields.requested_phone || user.phone || '' };
      const r = formBooking(f, parsed.files, { lawFirm: firm ? firm.name : user.firm_name, firmId: firm ? firm.id : null, firmUserId: user.id });
      if (r.error) return send(res, 400, FV.firmBookPage(user, firm, parsed.fields, r.error));
      if (!r.dup) sendRequestEmail(req, r.id, r.b);
      return redirect(res, `/firm/b/${r.id}?msg=${encodeURIComponent('Request received. Nutris will confirm your nurse shortly.')}`);
    }
    if ((mm = p.match(/^\/firm\/b\/(\d+)\/message$/)) && m === 'POST') {
      const b = getBooking(Number(mm[1]));
      if (!b) return redirect(res, '/firm');
      const f = await readBody(req);
      const body = String(f.body || '').trim().slice(0, 4000);
      if (body) {
        db.prepare("INSERT INTO exam_notes (booking_id, nurse_id, author, body, party) VALUES (?, NULL, 'firm', ?, 'firm')").run(b.id, `${user.name}: ${body}`);
        logEvent(b.id, `Law firm (${user.name}) sent an app message`);
        mailer.queueEmail({ to: V.OFFICE_EMAIL, kind: 'message', bookingId: b.id, recipient: 'office', subject: `App message from ${b.law_firm || user.name}: ${b.client_name}`,
          text: `${user.name}${b.law_firm ? ' at ' + b.law_firm : ''} wrote about ${b.client_name}'s exam on ${prettyDate(b.dme_date)}:\n\n${body}\n\nReply in the app:\n\n${appUrl(req)}/bookings/${b.id}#activity` });
        live.emit({ t: 'msg', b: b.id, from: b.law_firm || user.name, about: b.client_name || '', at: 'firmmsgs' });
      }
      return redirect(res, `/firm/b/${b.id}?msg=${encodeURIComponent(body ? 'Message sent to Nutris.' : 'Type a message first.')}#messages`);
    }
    if ((mm = p.match(/^\/firm\/b\/(\d+)(\/upload)?$/))) {
      const b = getBooking(Number(mm[1]));
      if (!b) return redirect(res, '/firm');
      if (m === 'GET' && !mm[2]) {
        const docs = db.prepare(`SELECT * FROM documents WHERE booking_id = ? AND kind IN (${FIRM_DOC_KINDS.map(() => '?').join(',')}) ORDER BY created_at`).all(b.id, ...FIRM_DOC_KINDS);
        const msgs = db.prepare("SELECT * FROM exam_notes WHERE booking_id = ? AND party = 'firm' ORDER BY created_at").all(b.id);
        db.prepare("UPDATE exam_notes SET seen_at = datetime('now') WHERE booking_id = ? AND party = 'firm' AND author = 'office' AND seen_at IS NULL").run(b.id);
        firmNew();
        return send(res, 200, FV.firmBookingPage(user, b, docs, fmsg, msgs));
      }
      if (m === 'POST' && mm[2]) {
        if (b.cancelled || b.dme_date < td) return redirect(res, `/firm/b/${b.id}`);
        let parsed;
        try { parsed = parseMultipart(await readRaw(req, FIRM_FILE_MAX + MB), req.headers['content-type']); }
        catch (e) { return redirect(res, `/firm/b/${b.id}?msg=${encodeURIComponent('That file is too large. Files can be up to 15 MB.')}`); }
        const kind = FIRM_DOC_KINDS.includes(parsed.fields.kind) ? parsed.fields.kind : 'other';
        const saved = saveDoc(b.id, kind, parsed.files.file, FIRM_FILE_MAX, 'firm');
        if (!saved) return redirect(res, `/firm/b/${b.id}?msg=${encodeURIComponent('That file could not be added. Use PDF, Word or a photo, up to 15 MB.')}`);
        if (kind === 'demand') db.prepare("UPDATE bookings SET demand_status = 'Received' WHERE id = ?").run(b.id);
        if (kind === 'response') db.prepare("UPDATE bookings SET response_status = 'Received' WHERE id = ?").run(b.id);
        return redirect(res, `/firm/b/${b.id}?msg=${encodeURIComponent(`Uploaded ${saved}. Thank you.`)}`);
      }
    }
    if ((mm = p.match(/^\/firm\/docs\/(\d+)$/)) && m === 'GET') {
      const d = db.prepare(`SELECT * FROM documents WHERE id = ? AND kind IN (${FIRM_DOC_KINDS.map(() => '?').join(',')})`).get(Number(mm[1]), ...FIRM_DOC_KINDS);
      const file = d && getBooking(d.booking_id) && path.join(db.DOCS_DIR, path.basename(d.stored));
      if (!file || !fs.existsSync(file)) return redirect(res, '/firm');
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': fs.statSync(file).size, 'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': `attachment; filename="${d.filename.replace(/"/g, '')}"` });
      return fs.createReadStream(file).pipe(res);
    }
    return redirect(res, '/firm');
  }

  // Signed-in nurse: only her own exams and files.
  if (sess.role === 'n') {
    const nurse = db.prepare('SELECT * FROM nurses WHERE id = ? AND active = 1 AND password_hash IS NOT NULL').get(sess.nurseId);
    if (!nurse || nurse.session_version !== sess.ver) return redirect(res, '/nurse/login', { 'Set-Cookie': 'ns=; HttpOnly; Path=/; Max-Age=0' });
    // First sign-in with a temporary password: she must choose her own before anything else.
    if (nurse.must_change || p === '/nurse/password') {
      if (p !== '/nurse/password') return redirect(res, '/nurse/password');
      if (m === 'GET') return send(res, 200, NV.setPasswordPage(nurse));
      if (m === 'POST') {
        const f = await readBody(req);
        const pw = String(f.password || '');
        if (pw.length < 8) return send(res, 400, NV.setPasswordPage(nurse, 'Use at least 8 characters.'));
        if (pw !== f.password2) return send(res, 400, NV.setPasswordPage(nurse, 'The two passwords do not match.'));
        if (checkPassword(pw, nurse.password_hash)) return send(res, 400, NV.setPasswordPage(nurse, 'Choose a new password, not the temporary one.'));
        db.prepare('UPDATE nurses SET password_hash = ?, must_change = 0, temp_expires = NULL, session_version = session_version + 1 WHERE id = ?').run(hashPassword(pw), nurse.id);
        return redirect(res, `/nurse?msg=${encodeURIComponent('Password saved. Welcome to your Nutris app.')}`, { 'Set-Cookie': sessionCookie(makeSession('n', nurse.id, nurse.session_version + 1)) });
      }
    }
    const nmsg = new URL(req.url, 'http://x').searchParams.get('msg') || '';
    const nurseNew = () => NV.setNew(db.prepare(`SELECT x.booking_id, b.client_name, b.dme_date FROM exam_notes x JOIN bookings b ON b.id = x.booking_id
      WHERE b.nurse_id = ? AND x.party = 'nurse' AND x.author = 'office' AND x.seen_at IS NULL GROUP BY x.booking_id ORDER BY MAX(x.created_at) DESC LIMIT 5`).all(nurse.id));
    nurseNew();
    const myOffers = offers.forNurse(nurse.id).map((o) => { const ob = db.prepare('SELECT * FROM bookings WHERE id = ?').get(o.booking_id); return { ...o, facts: offers.facts(ob, nurse, o.miles) }; });
    NV.setOffers(myOffers);
    // The nurse turns her own text alerts on (she must tick the box) or off.
    if (p === '/nurse/texts' && m === 'POST') {
      const f = await readBody(req);
      if (f.off) { db.prepare('UPDATE nurses SET sms_consent_at = NULL WHERE id = ?').run(nurse.id); return redirect(res, `/nurse?msg=${encodeURIComponent('Text alerts are off. You will still get emails and messages here.')}`); }
      if (!f.agree || !mailer.e164(nurse.phone)) return redirect(res, `/nurse?msg=${encodeURIComponent('Tick the box to turn on texts.')}`);
      db.prepare("UPDATE nurses SET sms_consent_at = datetime('now') WHERE id = ?").run(nurse.id);
      return redirect(res, `/nurse?msg=${encodeURIComponent('Text alerts are on.')}`);
    }
    if (p === '/nurse/offers' && m === 'GET') return send(res, 200, NV.offersPage(nurse, myOffers, nmsg));
    if ((mm = p.match(/^\/nurse\/offers\/(\d+)$/)) && m === 'POST') {
      const offer = db.prepare('SELECT * FROM job_offers WHERE id = ? AND nurse_id = ?').get(Number(mm[1]), nurse.id);
      if (!offer) return redirect(res, '/nurse/offers');
      const f = await readBody(req);
      const r = offers.answer(offer, f.a === 'yes', f.reason, appUrl(req));
      const say = r.state === 'yours' ? 'It is yours. The exam is now in your list with the client details.' : r.state === 'declined' ? 'Thanks for letting us know.' : 'Thanks. That one has already been covered.';
      return redirect(res, `${r.state === 'yours' ? '/nurse/b/' + offer.booking_id : '/nurse/offers'}?msg=${encodeURIComponent(say)}`);
    }
    const td = today();
    if (p === '/nurse' && m === 'GET') {
      const rows = db.prepare(`${BOOKING_SELECT} WHERE b.nurse_id = ? AND b.dme_date >= ? ORDER BY b.dme_date, b.dme_time`).all(nurse.id, td);
      return send(res, 200, NV.homePage(nurse, rows, nmsg));
    }
    if (p === '/nurse/history' && m === 'GET') {
      const rows = db.prepare(`${BOOKING_SELECT} WHERE b.nurse_id = ? AND b.dme_date < ? ORDER BY b.dme_date DESC, b.dme_time DESC LIMIT 1000`).all(nurse.id, td);
      return send(res, 200, NV.historyPage(nurse, rows));
    }
    if (p === '/nurse/videos' && m === 'GET') return send(res, 200, NV.videosPage(nurse, videosFor('nurse')));
    if ((mm = p.match(/^\/nurse\/videos\/file\/(\d+)$/)) && m === 'GET') return streamVideo(req, res, db.prepare("SELECT * FROM videos WHERE id = ? AND audience IN ('both', 'nurse')").get(Number(mm[1])));
    if (p === '/nurse/notes' && m === 'GET') {
      const rows = db.prepare(`SELECT x.*, b.client_name, b.dme_date FROM exam_notes x JOIN bookings b ON b.id = x.booking_id
        WHERE b.nurse_id = ? AND x.party = 'nurse' ORDER BY x.created_at DESC LIMIT 300`).all(nurse.id);
      return send(res, 200, NV.notesPage(nurse, rows, nmsg));
    }
    if ((mm = p.match(/^\/nurse\/b\/(\d+)(\/(called|upload|note))?$/))) {
      const id = Number(mm[1]);
      const b = db.prepare(`${BOOKING_SELECT} WHERE b.id = ? AND b.nurse_id = ?`).get(id, nurse.id);
      if (!b) return send(res, 404, NV.linkExpired());
      if (m === 'GET' && !mm[3]) {
        const docs = db.prepare('SELECT * FROM documents WHERE booking_id = ? ORDER BY created_at').all(id).filter(nurseCanSee);
        const notes = db.prepare("SELECT * FROM exam_notes WHERE booking_id = ? AND party = 'nurse' ORDER BY created_at").all(id);
        db.prepare("UPDATE exam_notes SET seen_at = datetime('now') WHERE booking_id = ? AND party = 'nurse' AND author = 'office' AND seen_at IS NULL").run(id);
        nurseNew();
        return send(res, 200, NV.examPage(nurse, b, docs, nmsg, notes));
      }
      if (m === 'POST' && mm[3] === 'note') {
        const f = await readBody(req);
        const body = String(f.body || '').trim().slice(0, 4000);
        if (body) db.prepare("INSERT INTO exam_notes (booking_id, nurse_id, author, body) VALUES (?, ?, 'nurse', ?)").run(id, nurse.id, body);
        if (body) {
          logEvent(id, `Nurse (${nurse.name}) sent an app message`);
          mailer.queueEmail({ to: V.OFFICE_EMAIL, kind: 'message', bookingId: id, recipient: 'office', subject: `App message from ${nurse.name}: ${b.client_name}`,
            text: `${nurse.name} wrote about ${b.client_name}'s exam on ${prettyDate(b.dme_date)}:\n\n${body}\n\nReply in the app:\n\n${appUrl(req)}/bookings/${id}#activity` });
          live.emit({ t: 'msg', b: id, from: nurse.name, about: b.client_name || '', at: 'notes' });
        }
        return redirect(res, `/nurse/b/${id}?msg=${encodeURIComponent('Message sent to Nutris.')}#notes`);
      }
      if (m === 'POST' && mm[3] === 'called' && !b.cancelled) {
        if (!b.client_called) logEvent(id, `Prep call marked done by ${nurse.name}`);
        db.prepare("UPDATE bookings SET client_called = 1, client_called_at = datetime('now') WHERE id = ?").run(id);
        return redirect(res, `/nurse/b/${id}?msg=${encodeURIComponent('Marked as called. The office can see it.')}`);
      }
      if (m === 'POST' && mm[3] === 'upload' && !b.cancelled) {
        let parsed;
        try { parsed = parseMultipart(await readRaw(req, STAFF_FILE_MAX + MB), req.headers['content-type']); }
        catch (e) { return redirect(res, `/nurse/b/${id}?msg=${encodeURIComponent('That file is too large. The limit is 150 MB.')}`); }
        const kind = ['summary', 'audio', 'other'].includes(parsed.fields.kind) ? parsed.fields.kind : 'other';
        const saved = saveDoc(id, kind, parsed.files.file, STAFF_FILE_MAX, 'nurse');
        if (!saved) return redirect(res, `/nurse/b/${id}?msg=${encodeURIComponent('That file type is not supported. Use PDF, Word, MP3, M4A or WAV.')}`);
        const kinds = db.prepare('SELECT DISTINCT kind FROM documents WHERE booking_id = ?').all(id).map((r) => r.kind);
        if (kinds.includes('summary') && kinds.includes('audio')) db.prepare('UPDATE bookings SET report_received = 1 WHERE id = ?').run(id);
        return redirect(res, `/nurse/b/${id}?msg=${encodeURIComponent(`${saved} uploaded. Thank you!`)}`);
      }
    }
    if (p === '/nurse/away') {
      if (m === 'POST') {
        const f = await readBody(req);
        if (f.delete) {
          db.prepare('DELETE FROM time_off WHERE id = ? AND nurse_id = ?').run(Number(f.delete), nurse.id);
          return redirect(res, `/nurse/away?msg=${encodeURIComponent('Removed.')}`);
        }
        const okDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
        if (!okDate(f.start_date) || !okDate(f.end_date) || f.end_date < f.start_date || f.end_date < td) return redirect(res, `/nurse/away?msg=${encodeURIComponent('Pick a start and end date in the future.')}`);
        db.prepare("INSERT INTO time_off (nurse_id, start_date, end_date, note, added_by) VALUES (?, ?, ?, ?, 'nurse')").run(nurse.id, f.start_date, f.end_date, (f.note || '').trim().slice(0, 200) || null);
        return redirect(res, `/nurse/away?msg=${encodeURIComponent('Saved. The office will not offer you exams on those dates.')}`);
      }
      const list = db.prepare('SELECT * FROM time_off WHERE nurse_id = ? AND end_date >= ? ORDER BY start_date').all(nurse.id, td);
      return send(res, 200, NV.awayPage(nurse, list, nmsg));
    }
    if ((mm = p.match(/^\/nurse\/docs\/(\d+)$/)) && m === 'GET') {
      const d = db.prepare('SELECT d.* FROM documents d JOIN bookings b ON b.id = d.booking_id WHERE d.id = ? AND b.nurse_id = ?').get(Number(mm[1]), nurse.id);
      const file = d && path.join(db.DOCS_DIR, path.basename(d.stored));
      if (!d || !nurseCanSee(d) || !fs.existsSync(file)) return send(res, 404, NV.linkExpired());
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': fs.statSync(file).size, 'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': `attachment; filename="${d.filename.replace(/"/g, '')}"` });
      return fs.createReadStream(file).pipe(res);
    }
    return redirect(res, '/nurse');
  }
  if (sess.role !== 's') return redirect(res, '/login');
  if (isNurseArea) return redirect(res, '/');
  V.setUnread(db.prepare("SELECT COUNT(*) c FROM exam_notes WHERE author IN ('nurse', 'firm') AND read_at IS NULL").get().c);
  V.setAppUrl(appUrl(req));
  V.setXero(xero.connected());
  V.setDoctors(db.doctorNames);
  V.setLists(db.formLists);
  V.setExtraNames(fees.extraNames);

  if (p === '/live'
 && m === 'GET') return live.stream(req, res);
  const msg = url.searchParams.get('msg') || '';
  const t = today();

  // Today
  if (p === '/' && m === 'GET') {
    const upcomingWhere = `b.cancelled = 0 AND b.dme_date >= ?`;
    const data = {
      needNurse: db.prepare(`${BOOKING_SELECT} WHERE ${upcomingWhere} AND b.nurse_id IS NULL ORDER BY b.dme_date, b.dme_time`).all(t),
      prepCalls: db.prepare(`${BOOKING_SELECT} WHERE ${upcomingWhere} AND b.dme_date <= ? AND b.nurse_id IS NOT NULL AND b.client_called = 0 AND n.password_hash IS NOT NULL ORDER BY b.dme_date, b.dme_time`).all(t, addDays(t, 2)),
      missingDocs: db.prepare(`${BOOKING_SELECT} WHERE ${upcomingWhere} AND (b.demand_status IN (?, ?) OR b.response_status IN (?, ?)) ORDER BY b.dme_date`).all(t, ...MISSING, ...MISSING),
      upcoming: db.prepare(`${BOOKING_SELECT} WHERE ${upcomingWhere} AND b.dme_date <= ? ORDER BY b.dme_date, b.dme_time`).all(t, addDays(t, 6)),
      newNotes: db.prepare(NOTE_SELECT + " WHERE x.author IN ('nurse', 'firm') AND x.read_at IS NULL ORDER BY x.created_at DESC LIMIT 50").all(),
      urgent: db.prepare(`${BOOKING_SELECT} WHERE ${upcomingWhere} AND b.dme_date <= ? AND (b.nurse_id IS NULL OR (b.client_called = 0 AND n.password_hash IS NOT NULL) OR b.demand_status IN (?, ?) OR b.response_status IN (?, ?))
        ORDER BY b.dme_date, b.dme_time`).all(t, addDays(t, 2), ...MISSING, ...MISSING),
    };
    // Month calendar: ?m=YYYY-MM, optional nurse and state filters.
    // Calendar: v = month | week | day, d = the date in view (old ?m=YYYY-MM links still work).
    const view = ['month', 'week', 'day'].includes(url.searchParams.get('v')) ? url.searchParams.get('v') : url.searchParams.get('m') ? 'month' : 'day';
    const qd = url.searchParams.get('d') || '';
    const qm = url.searchParams.get('m') || '';
    const calDate = /^\d{4}-\d{2}-\d{2}$/.test(qd) ? qd : /^\d{4}-\d{2}$/.test(qm) ? `${qm}-01` : t;
    const from = addDays(calDate, -45);
    const to = addDays(calDate, 45);
    const fNurse = url.searchParams.get('nurse') || '';
    const fState = STATES.includes(url.searchParams.get('state')) ? url.searchParams.get('state') : '';
    let calRows = db.prepare(`${BOOKING_SELECT} WHERE b.dme_date BETWEEN ? AND ? ORDER BY b.dme_date, b.dme_time`).all(from, to);
    if (fNurse) calRows = calRows.filter((b) => b.nurse_name === fNurse);
    if (fState) calRows = calRows.filter((b) => b.state === fState);
    const calAway = db.prepare('SELECT o.*, n.name FROM time_off o JOIN nurses n ON n.id = o.nurse_id WHERE o.start_date <= ? AND o.end_date >= ? ORDER BY n.name').all(calDate, calDate);
    // The Hourly sheet starts in step with the calendar. Picking a date on the sheet (hd) lets it move on its own.
    const qh = url.searchParams.get('hd') || '';
    const hd = /^\d{4}-\d{2}-\d{2}$/.test(qh) ? qh : '';
    let sheet = null;
    if (hd) {
      let hRows = db.prepare(`${BOOKING_SELECT} WHERE b.dme_date = ? ORDER BY b.dme_time`).all(hd);
      if (fNurse) hRows = hRows.filter((b) => b.nurse_name === fNurse);
      if (fState) hRows = hRows.filter((b) => b.state === fState);
      sheet = { date: hd, rows: hRows, away: db.prepare('SELECT o.*, n.name FROM time_off o JOIN nurses n ON n.id = o.nurse_id WHERE o.start_date <= ? AND o.end_date >= ? ORDER BY n.name').all(hd, hd) };
    }
    data.cal = { sheet, away: calAway, view, date: calDate, rows: calRows, filters: { hd, nurse: fNurse, state: fState,
      nurses: db.prepare('SELECT DISTINCT name FROM nurses WHERE active = 1 ORDER BY name').all().map((r) => r.name),
      states: db.prepare('SELECT DISTINCT state FROM bookings ORDER BY state').all().map((r) => r.state) } };
    data.accounts = accountsHtml('today');
    return send(res, 200, V.todayPage(data, msg));
  }

  // Bookings list
  if (p === '/bookings' && m === 'GET') {
    const show = ['upcoming', 'past', 'all'].includes(url.searchParams.get('show')) ? url.searchParams.get('show') : 'upcoming';
    const date = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('date') || '') ? url.searchParams.get('date') : '';
    if (date) return send(res, 200, V.bookingsPage(db.prepare(`${BOOKING_SELECT} WHERE b.dme_date = ? ORDER BY b.dme_time`).all(date), 'all', msg, date));
    const rows = show === 'upcoming'
      ? db.prepare(`${BOOKING_SELECT} WHERE b.dme_date >= ? ORDER BY b.dme_date, b.dme_time`).all(t)
      : show === 'past'
        ? db.prepare(`${BOOKING_SELECT} WHERE b.dme_date < ? ORDER BY b.dme_date DESC LIMIT 500`).all(t)
        : db.prepare(`${BOOKING_SELECT} ORDER BY b.dme_date DESC LIMIT 1000`).all();
    return send(res, 200, V.bookingsPage(rows, show, msg));
  }
  if (p === '/bookings/new' && m === 'GET') return send(res, 200, V.newBookingPage());
  if (p === '/bookings' && m === 'POST') {
    let raw, files = {};
    if (/^multipart\/form-data/i.test(req.headers['content-type'] || '')) {
      try { const parsed = parseMultipart(await readRaw(req, 2 * STAFF_FILE_MAX + MB), req.headers['content-type']); raw = parsed.fields; files = parsed.files; }
      catch (e) { return send(res, 400, V.layout('Too large', '<section class="card"><p>Those files are too large. The limit is 150 MB each. <a href="javascript:history.back()">Go back</a></p></section>')); }
    } else raw = await readBody(req);
    const b = cleanBooking(raw);
    b.date_received = b.date_received || today();
    if (!b.dme_date || !b.client_name || !b.state) return send(res, 400, V.layout('Missing info', '<section class="card"><p>Date, client name and state are required. <a href="javascript:history.back()">Go back</a></p></section>'));
    const twin = recentTwin(b, 2);
    if (twin) return redirect(res, `/bookings/${twin.id}?msg=${encodeURIComponent('This job was already saved a moment ago, so a second copy was not made.')}`);
    const newId = insertBooking(b);
    logEvent(newId, 'Job added by the office');
    const added = [];
    for (const k of ['demand', 'response']) {
      const saved = saveDoc(newId, k, files[`${k}_file`], STAFF_FILE_MAX, 'staff');
      if (saved) { db.prepare(`UPDATE bookings SET ${k}_status = 'Received' WHERE id = ?`).run(newId); added.push(saved); }
      else if (files[`${k}_file`] && files[`${k}_file`].data.length) added.push(`(${files[`${k}_file`].filename} was not a supported file type)`);
    }
    const loginNote = raw.make_login ? ' ' + makeLoginFromBooking(newId, appUrl(req)) : '';
    return redirect(res, `/bookings/${newId}?msg=${encodeURIComponent(`Job saved.${added.length ? ` Letters: ${added.join(', ')}.` : ''}${loginNote} Pick a nurse below.`)}`);
  }

  if ((mm = p.match(/^\/bookings\/(\d+)\/note$/)) && m === 'POST') {
    const id = Number(mm[1]);
    const b = db.prepare('SELECT * FROM bookings WHERE id = ?').get(id);
    const f = await readBody(req);
    const body = String(f.body || '').trim().slice(0, 4000);
    const party = f.to === 'firm' ? 'firm' : 'nurse';
    const toInbox = f.back === 'messages';
    if (!b || !body || (party === 'nurse' && !b.nurse_id)) return redirect(res, toInbox ? '/messages' : `/bookings/${id}#activity`);
    const told = officeMessage(b, party, body, appUrl(req));
    db.prepare("UPDATE exam_notes SET read_at = datetime('now') WHERE booking_id = ? AND party = ? AND author <> 'office' AND read_at IS NULL").run(id, party);
    const who = party === 'firm' ? 'law firm' : 'nurse';
    if (toInbox) return redirect(res, `/messages?msg=${encodeURIComponent(told ? `Message sent to the ${who} by email. It also shows in their Nutris account, and their reply comes back here.` : `Message saved, but there is no email on file for the ${who}, so nobody was told. Add their email first.`)}`);
    return redirect(res, `/bookings/${id}?msg=${encodeURIComponent(told ? `Message sent to the ${who} by email. It also shows in their Nutris account, and their reply comes back here.` : `Message saved, but there is no email on file for the ${who}, so nobody was told. Add their email first.`)}#${party === 'firm' ? 'firmmsgs' : 'notes'}`);
  }
  if (p === '/notes' && m === 'GET') {
    const rows = db.prepare(NOTE_SELECT + " WHERE x.author = 'nurse' ORDER BY (x.read_at IS NULL) DESC, x.created_at DESC LIMIT 300").all();
    return send(res, 200, V.notesPage(rows));
  }
  if ((mm = p.match(/^\/bookings\/(\d+)\/called$/)) && m === 'POST') {
    db.prepare("UPDATE bookings SET client_called = 1, client_called_at = datetime('now') WHERE id = ?").run(Number(mm[1]));
    logEvent(Number(mm[1]), 'Prep call marked done');
    return redirect(res, `/?msg=${encodeURIComponent('Prep call marked done.')}`);
  }
  // Remove a file from a booking (kept in Deleted files so it can be restored), or restore it.
  if ((mm = p.match(/^\/bookings\/(\d+)\/doc-(delete|restore|purge)$/)) && m === 'POST') {
    const f = await readBody(req);
    const id = Number(mm[1]), docId = Number(f.doc_id);
    const back = (t) => redirect(res, `/bookings/${id}?msg=${encodeURIComponent(t)}#files`);
    const COLS = 'id, booking_id, kind, filename, stored, size, uploaded_by, created_at';
    if (mm[2] === 'delete') {
      const d = db.prepare('SELECT * FROM documents WHERE id = ? AND booking_id = ?').get(docId, id);
      if (!d) return back('File not found.');
      db.prepare(`INSERT OR REPLACE INTO deleted_documents (${COLS}) SELECT ${COLS} FROM documents WHERE id = ?`).run(docId);
      db.prepare('DELETE FROM documents WHERE id = ?').run(docId);
      logEvent(id, `File deleted: ${d.filename} (can be restored under Deleted files)`);
      return back(`${d.filename} deleted. You can restore it under Deleted files.`);
    }
    const d = db.prepare('SELECT * FROM deleted_documents WHERE id = ? AND booking_id = ?').get(docId, id);
    if (!d) return back('File not found.');
    if (mm[2] === 'restore') {
      db.prepare(`INSERT INTO documents (${COLS}) SELECT ${COLS} FROM deleted_documents WHERE id = ?`).run(docId);
      db.prepare('DELETE FROM deleted_documents WHERE id = ?').run(docId);
      logEvent(id, `File restored: ${d.filename}`);
      return back(`${d.filename} restored.`);
    }
    db.prepare('DELETE FROM deleted_documents WHERE id = ?').run(docId);
    try { fs.unlinkSync(path.join(db.DOCS_DIR, path.basename(d.stored))); } catch (e) { /* already gone */ }
    logEvent(id, `File permanently deleted: ${d.filename}`);
    return back(`${d.filename} permanently deleted.`);
  }
  // Change a file's type from the Files tab.
  if ((mm = p.match(/^\/bookings\/(\d+)\/doc-kind$/)) && m === 'POST') {
    const f = await readBody(req);
    const id = Number(mm[1]);
    if (DOC_KINDS.includes(f.kind) && db.prepare('UPDATE documents SET kind = ? WHERE id = ? AND booking_id = ?').run(f.kind, Number(f.doc_id), id).changes) {
      if (f.kind === 'demand') db.prepare("UPDATE bookings SET demand_status = 'Received' WHERE id = ?").run(id);
      if (f.kind === 'response') db.prepare("UPDATE bookings SET response_status = 'Received' WHERE id = ?").run(id);
    }
    return redirect(res, `/bookings/${id}?msg=${encodeURIComponent('File type updated.')}#files`);
  }
  // Hourly sheet: save one cell (value or highlight color).
  if ((mm = p.match(/^\/bookings\/(\d+)\/cell$/)) && m === 'POST') {
    const json = (o, code = 200) => send(res, code, JSON.stringify(o), { 'Content-Type': 'application/json; charset=utf-8' });
    const id = Number(mm[1]);
    const b = db.prepare('SELECT * FROM bookings WHERE id = ?').get(id);
    if (!b) return json({ error: 'Booking not found' }, 404);
    let j = {};
    try { j = JSON.parse((await readRaw(req, 20000)).toString('utf8') || '{}'); } catch (e) { return json({ error: 'Bad request' }, 400); }
    const TEXT = ['law_firm', 'client_name', 'client_phone', 'language', 'fee', 'requested_by', 'requested_email', 'city', 'doctor', 'notes', 'missing_info'];
    const field = String(j.field || '');
    if (![...TEXT, 'dme_date', 'date_received', 'dme_time', 'nurse'].includes(field)) return json({ error: 'That cell cannot be edited here' }, 400);
    if ('color' in j) {
      const color = ['yellow', 'purple', 'magenta', 'cyan', 'red', 'blue', 'green', 'orange'].includes(j.color) ? j.color : '';
      let colors = {}; try { colors = JSON.parse(b.cell_colors || '{}'); } catch (e) { colors = {}; }
      if (color) colors[field] = color; else delete colors[field];
      db.prepare('UPDATE bookings SET cell_colors = ? WHERE id = ?').run(JSON.stringify(colors), id);
      res.liveDone = true; live.emit({ t: 'cell', b: id, f: field, color });
      return json({ ok: true });
    }
    if (field === 'nurse') return json({ error: 'Open the job to change the nurse' }, 400);
    const raw = String(j.value ?? '').trim().slice(0, 2000);
    const imp = require('./lib/importer');
    let value = raw || null, shown = raw, reload = false;
    if (field === 'dme_date' || field === 'date_received') {
      const year = Number((b[field] || b.dme_date || today()).slice(0, 4));
      value = raw ? imp.toDate(raw, year) : null;
      if (raw && !value) return json({ error: 'Type the date like 1207 or 12/7' });
      if (field === 'dme_date' && !value) return json({ error: 'The exam date is required' });
      shown = value ? value.slice(5, 7) + value.slice(8, 10) : '';
      reload = field === 'dme_date' && value !== b.dme_date;
    } else if (field === 'dme_time') {
      value = raw ? imp.toTime(raw) : null;
      if (raw && !value) return json({ error: 'Type the time like 9:00 AM' });
      shown = prettyTime(value);
      reload = value !== b.dme_time;
    } else if (field === 'client_name' && !value) {
      return json({ error: 'The client name is required' });
    } else if (field === 'requested_email' && value && !EMAIL_RE.test(value)) {
      return json({ error: 'That is not a valid email' });
    }
    db.prepare(`UPDATE bookings SET ${field} = ? WHERE id = ?`).run(value, id);
    logChanges(id, b, { [field]: value }, ' on the Hourly sheet');
    // A highlight flags a cell that needs attention. Once its value is fixed or filled in, the flag comes off by itself.
    let cleared = false;
    if (String(b[field] ?? '') !== String(value ?? '')) {
      let colors = {}; try { colors = JSON.parse(b.cell_colors || '{}'); } catch (e) { colors = {}; }
      if (colors[field]) { delete colors[field]; db.prepare('UPDATE bookings SET cell_colors = ? WHERE id = ?').run(JSON.stringify(colors), id); cleared = true; }
    }
    // Other open sheets get just this cell; a new exam date moves the row, so that one refreshes the page instead.
    if (field !== 'dme_date') {
      res.liveDone = true; live.emit({ t: 'cell', b: id, f: field, v: shown || '' });
      if (cleared) live.emit({ t: 'cell', b: id, f: field, color: '' });
    }
    return json({ ok: true, shown: shown || '', reload, cleared });
  }
  // ---------- booking page: team notes, billing, invoice, files ----------
  // One-click cancel / restore / delete from the booking's toolbar.
  if ((mm = p.match(/^\/bookings\/(\d+)\/(cancel|restore|delete)$/)) && m === 'POST') {
    const id = Number(mm[1]), action = mm[2];
    const b = db.prepare('SELECT * FROM bookings WHERE id = ?').get(id);
    if (!b) return send(res, 404, V.notFound());
    if (action !== 'delete') {
      // Cancelling keeps everything on record; nothing is emailed or texted.
      const to = action === 'cancel' ? 1 : 0;
      if (!!b.cancelled !== !!to) { db.prepare('UPDATE bookings SET cancelled = ? WHERE id = ?').run(to, id); logEvent(id, to ? 'Booking cancelled' : 'Booking restored (no longer cancelled)'); }
      return redirect(res, `/bookings/${id}?msg=${encodeURIComponent(to ? 'Booking cancelled. It stays on record and can be restored from the toolbar.' : 'Booking restored.')}`);
    }
    // Permanent delete: only for a booking that is already cancelled (two deliberate steps). Removes its files and history too.
    if (!b.cancelled) return redirect(res, `/bookings/${id}?msg=${encodeURIComponent('Cancel the job first. Only cancelled jobs can be deleted forever.')}`);
    const stored = [...db.prepare('SELECT stored FROM documents WHERE booking_id = ?').all(id), ...db.prepare('SELECT stored FROM deleted_documents WHERE booking_id = ?').all(id)].map((d) => d.stored);
    db.exec('BEGIN');
    try {
      for (const t of ['documents', 'deleted_documents', 'exam_notes', 'booking_activity', 'invoice_items', 'auto_log', 'outbox']) db.prepare(`DELETE FROM ${t} WHERE booking_id = ?`).run(id);
      addr.learn(); db.learnPeople();
      db.learnDoctors(); // keep this job's doctor in the suggestions even after the job is gone
      db.prepare('DELETE FROM bookings WHERE id = ?').run(id);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    for (const f of stored) { try { fs.unlinkSync(path.join(db.DOCS_DIR, path.basename(f))); } catch (e) { /* already gone */ } }
    return redirect(res, `/bookings?msg=${encodeURIComponent(`${b.client_name}'s job for ${prettyDate(b.dme_date)} was deleted.`)}`);
  }
  if ((mm = p.match(/^\/bookings\/(\d+)\/(activity|billing|invoice|invoice-email|paid|files\.zip)$/))) {
    const id = Number(mm[1]);
    const b = db.prepare(`${BOOKING_SELECT} WHERE b.id = ?`).get(id);
    if (!b) return send(res, 404, V.notFound());
    const back = (t, tab = '') => redirect(res, `/bookings/${id}?msg=${encodeURIComponent(t)}${tab ? '#' + tab : ''}`);
    const items = () => db.prepare('SELECT * FROM invoice_items WHERE booking_id = ? ORDER BY sort, id').all(id);
    const total = (list) => list.reduce((n, x) => n + x.qty * x.price, 0);
    const ensureInvoiceNo = () => {
      if (b.invoice_number) return b.invoice_number;
      const no = `N-${id}`;
      db.prepare('UPDATE bookings SET invoice_number = ? WHERE id = ?').run(no, id);
      return (b.invoice_number = no);
    };
    if (mm[2] === 'activity' && m === 'POST') {
      const f = await readBody(req);
      const body = String(f.body || '').trim().slice(0, 4000);
      if (!body) return back('Type a note first.');
      if (f.to === 'nurse' && b.nurse_id) {
        const told = officeMessage(b, 'nurse', body, appUrl(req));
        return back(told ? 'Message sent to the nurse by email. It also shows in the nurse app, and the reply comes back here.' : 'Message saved, but the nurse has no email on file, so nobody was told.');
      }
      if (f.to === 'firm') {
        const told = officeMessage(b, 'firm', body, appUrl(req));
        return back(told ? 'Message sent to the law firm by email. It also shows in their Nutris account, and the reply comes back here.' : 'Message saved, but there is no email on file for this law firm, so nobody was told.');
      }
      db.prepare('INSERT INTO booking_activity (booking_id, body) VALUES (?, ?)').run(id, body);
      return back('Note added.');
    }
    if (mm[2] === 'billing' && m === 'POST') {
      const f = await readBody(req);
      db.prepare('UPDATE bookings SET billing_address = ?, work_completed = ?, invoice_number = ?, invoice_approved = ? WHERE id = ?')
        .run(String(f.billing_address || '').trim().slice(0, 500) || null, String(f.work_completed || '').trim().slice(0, 4000) || null,
          ((x) => (b.invoice_number === `N-${id}` && (!x || x === String(id)) ? b.invoice_number : x || null))(String(f.invoice_number || '').trim().slice(0, 40)), f.invoice_approved ? 1 : 0, id);
      db.prepare('DELETE FROM invoice_items WHERE booking_id = ?').run(id);
      const ins = db.prepare('INSERT INTO invoice_items (booking_id, code, name, qty, price, sort) VALUES (?, ?, ?, ?, ?, ?)');
      for (let i = 0; i < 30; i++) {
        const name = String(f[`item_name_${i}`] || '').trim();
        if (!name) continue;
        const qty = Math.max(0, Number(String(f[`item_qty_${i}`] || '1').replace(/[^0-9.]/g, '')) || 0);
        const price = Number(String(f[`item_price_${i}`] || '0').replace(/[^0-9.-]/g, '')) || 0;
        ins.run(id, String(f[`item_code_${i}`] || '').trim().slice(0, 30) || null, name.slice(0, 200), qty, price, i);
      }
      const t = total(items());
      if (t) db.prepare('UPDATE bookings SET fee = ? WHERE id = ?').run(t.toFixed(2), id);
      logEvent(id, `Invoice saved${t ? `: total $${t.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : ''}`);
      if (f.produce) return redirect(res, `/bookings/${id}/invoice`);
      return back('Invoice saved.', 'invoice');
    }
    if (mm[2] === 'invoice' && m === 'GET') {
      let list = items();
      if (!list.length) list = fees.defaultLines(b);
      const no = ensureInvoiceNo();
      // Job Notes: say once that the invoice was created, and again only if its total changes.
      const money = '$' + total(list).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const last = db.prepare("SELECT body FROM booking_activity WHERE booking_id = ? AND kind = 'event' AND (body LIKE 'Invoice % created%' OR body LIKE 'Invoice % updated%') ORDER BY id DESC").get(id);
      if (!last) logEvent(id, `Invoice ${no} created: total ${money}`);
      else if (!last.body.endsWith(`total ${money}`)) logEvent(id, `Invoice ${no} updated: total ${money}`);
      return send(res, 200, V.invoiceDocument({ ...b, invoice_number: no }, list, total(list), mailer.enabled()));
    }
    if (mm[2] === 'invoice-email' && m === 'POST') {
      if (!b.requested_email) return back('Add the law firm email first (Exam details).', 'invoice');
      let list = items();
      if (!list.length) list = fees.defaultLines(b);
      const no = ensureInvoiceNo();
      const $ = (n) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      const lines = list.map((x) => `  ${x.name}${x.qty !== 1 ? ` (${x.qty} x ${$(x.price)})` : ''}: ${$(x.qty * x.price)}`).join('\n');
      mailer.queueEmail({ to: b.requested_email, kind: 'invoice', bookingId: id, recipient: 'firm', subject: `Invoice ${no}: ${b.client_name}, DME ${b.dme_date}`,
        text: `Hello${b.requested_by ? ' ' + String(b.requested_by).split(' ')[0] : ''},\n\nPlease find the invoice for ${b.client_name}'s defense medical exam on ${b.dme_date}${b.doctor ? ` with ${b.doctor}` : ''}.\n\nInvoice: ${no}\n${lines}\nTotal: ${$(total(list))}\n\nQuestions about this invoice? Reply to this email or call 1-833-WE-DO-DME’s.\n\nThank you for choosing Nutris\n1-833-WE-DO-DME’s · ${V.OFFICE_EMAIL}` });
      db.prepare("UPDATE bookings SET invoice_sent_at = datetime('now') WHERE id = ?").run(id);
      logEvent(id, `Invoice ${no} sent to the law firm (${b.requested_email})`);
      let xnote = '';
      if (xero.connected() && xero.status().auto) {
        try { const r = await xero.pushInvoice(id); xnote = ` Also ${r.updated ? 'updated in' : 'sent to'} Xero.`; }
        catch (e) { xnote = ` Xero did not take it: ${e.message}`; }
      }
      return back((mailer.enabled() ? `Invoice ${no} emailed to ${b.requested_email}.` : `Invoice ${no} saved to send once email is set up.`) + xnote, 'invoice');
    }
    if (mm[2] === 'paid' && m === 'POST') {
      db.prepare(`UPDATE bookings SET paid_at = ${b.paid_at ? 'NULL' : "datetime('now')"} WHERE id = ?`).run(id);
      logEvent(id, b.paid_at ? 'Invoice marked as not paid' : 'Invoice marked as paid');
      return back(b.paid_at ? 'Marked as not paid.' : 'Marked as paid.', 'invoice');
    }
    if (mm[2] === 'files.zip' && m === 'GET') {
      const docs = db.prepare('SELECT * FROM documents WHERE booking_id = ? ORDER BY created_at').all(id);
      if (!docs.length) return back('No files to download yet.', 'files');
      const safe = String(b.client_name || 'booking').replace(/[^A-Za-z0-9 _-]+/g, '').trim().replace(/\s+/g, '_') || 'booking';
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${safe}_${b.dme_date}_files.zip"`, 'X-Content-Type-Options': 'nosniff' });
      return require('./lib/zip').streamZip(res, docs.map((d) => ({ name: d.filename, path: path.join(db.DOCS_DIR, path.basename(d.stored)) })));
    }
    return redirect(res, `/bookings/${id}`);
  }
  // The usual fee for an exam location, learned from past jobs (office only).
  if (p === '/fees/suggest' && m === 'GET') {
    const g = (k) => String(url.searchParams.get(k) || '').trim().slice(0, 120);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify(fees.suggest({ city: g('city'), state: g('state'), zip: g('zip'), firm: g('firm') }) || {}));
  }
  // ---------- Xero (office only): send invoices to the books and read back payments ----------
  if (p === '/xero' && m === 'GET') {
    const st = xero.status();
    let accounts = [];
    if (st.connected) { try { accounts = await xero.revenueAccounts(); } catch (e) { st.lastError = st.lastError || e.message; } }
    const rows = db.prepare(`SELECT b.id, b.client_name, b.law_firm, b.dme_date, b.fee, b.invoice_number, b.invoice_sent_at, b.paid_at, b.xero_invoice_id, b.xero_status, b.xero_amount_due, b.xero_synced_at, b.xero_error,
      (SELECT SUM(qty * price) FROM invoice_items i WHERE i.booking_id = b.id) AS items_total
      FROM bookings b WHERE b.cancelled = 0 AND (b.invoice_sent_at IS NOT NULL OR b.xero_invoice_id IS NOT NULL OR b.xero_error IS NOT NULL) ORDER BY COALESCE(b.invoice_sent_at, b.xero_synced_at) DESC LIMIT 400`).all();
    return send(res, 200, FV.xeroPage(st, rows, accounts, xero.redirectUri(appUrl(req)), msg));
  }
  if (p === '/xero/connect' && m === 'GET') {
    if (!xero.configured()) return redirect(res, '/xero');
    return redirect(res, xero.authUrl(appUrl(req)));
  }
  if (p === '/xero/callback' && m === 'GET') {
    if (url.searchParams.get('error')) return redirect(res, '/xero?msg=' + encodeURIComponent('Xero was not connected: the request was declined.'));
    try {
      const org = await xero.finishConnect(url.searchParams.get('code') || '', url.searchParams.get('state') || '', appUrl(req));
      return redirect(res, '/xero?msg=' + encodeURIComponent(`Connected to Xero: ${org.name}.`));
    } catch (e) { return redirect(res, '/xero?msg=' + encodeURIComponent(e.message)); }
  }
  if (p === '/xero/settings' && m === 'POST') {
    const f = await readBody(req);
    if (f.org) xero.chooseOrg(String(f.org));
    xero.set('xero_mode', f.mode === 'AUTHORISED' ? 'AUTHORISED' : 'DRAFT');
    xero.set('xero_account', String(f.account || '').trim().slice(0, 20));
    xero.set('xero_terms', Math.min(120, Math.max(0, Number(f.terms) || 30)));
    xero.set('xero_auto', f.auto ? '1' : '0');
    return redirect(res, '/xero?msg=' + encodeURIComponent('Xero settings saved.'));
  }
  if (p === '/xero/disconnect' && m === 'POST') { xero.disconnect(); return redirect(res, '/xero?msg=' + encodeURIComponent('Disconnected from Xero. Invoices already in Xero were not changed.')); }
  if (p === '/xero/sync' && m === 'POST') {
    try { const r = await xero.sync(); return redirect(res, '/xero?msg=' + encodeURIComponent(`Checked ${r.checked} invoice${r.checked === 1 ? '' : 's'} in Xero. ${r.paid} newly marked paid.`)); }
    catch (e) { return redirect(res, '/xero?msg=' + encodeURIComponent('Could not check Xero: ' + e.message)); }
  }
  if (p === '/xero/send-all' && m === 'POST') {
    const ids = db.prepare('SELECT id FROM bookings WHERE cancelled = 0 AND invoice_sent_at IS NOT NULL AND xero_invoice_id IS NULL ORDER BY invoice_sent_at LIMIT 50').all().map((r) => r.id);
    let ok = 0, bad = 0;
    for (const id of ids) { try { await xero.pushInvoice(id); ok++; } catch { bad++; } }
    return redirect(res, '/xero?msg=' + encodeURIComponent(`${ok} invoice${ok === 1 ? '' : 's'} sent to Xero${bad ? `, ${bad} could not be sent (see the red notes below)` : ''}.`));
  }
  if ((mm = p.match(/^\/xero\/send\/(\d+)$/)) && m === 'POST') {
    const id = Number(mm[1]);
    const f = await readBody(req);
    const to = f.back === 'job' ? `/bookings/${id}` : '/xero';
    const tail = f.back === 'job' ? '#invoice' : '';
    try { const r = await xero.pushInvoice(id); return redirect(res, `${to}?msg=${encodeURIComponent(`Invoice ${r.number} ${r.updated ? 'updated in' : 'sent to'} Xero as ${r.status === 'DRAFT' ? 'a draft' : 'approved'}.`)}${tail}`); }
    catch (e) { return redirect(res, `${to}?msg=${encodeURIComponent('Xero: ' + e.message)}${tail}`); }
  }
  if (p === '/invoices' && m === 'GET') {
    const show = ['ready', 'invoiced', 'paid', 'upcoming', 'all'].includes(url.searchParams.get('show')) ? url.searchParams.get('show') : 'ready';
    const month = /^\d{4}-\d{2}$/.test(url.searchParams.get('m') || '') ? url.searchParams.get('m') : '';
    const rows = db.prepare(`${BOOKING_SELECT.replace('SELECT b.*,', 'SELECT b.*, (SELECT SUM(qty * price) FROM invoice_items i WHERE i.booking_id = b.id) AS items_total,')} WHERE b.cancelled = 0 ${month ? 'AND substr(b.dme_date, 1, 7) = ?' : ''} ORDER BY b.dme_date DESC, b.dme_time LIMIT 3000`).all(...(month ? [month] : []));
    const months = db.prepare('SELECT DISTINCT substr(dme_date, 1, 7) AS m FROM bookings ORDER BY m DESC LIMIT 24').all().map((r) => r.m);
    return send(res, 200, V.invoicesPage(rows, show, month, months, msg));
  }
  if ((mm = p.match(/^\/bookings\/(\d+)\/everyone$/)) && m === 'POST') {
    const id = Number(mm[1]);
    const b = db.prepare(`${BOOKING_SELECT} WHERE b.id = ?`).get(id);
    if (!b) return redirect(res, '/bookings');
    const nurse = b.nurse_id ? db.prepare('SELECT * FROM nurses WHERE id = ?').get(b.nurse_id) : null;
    const list = auto.everyoneEmails(b, nurse, appUrl(req));
    list.forEach((e) => mailer.queueEmail({ to: e.to, subject: e.subject, text: e.text, kind: 'reminder', bookingId: id, recipient: e.who }));
    const names = list.map((e) => ({ firm: 'law firm', nurse: 'nurse', client: 'client' }[e.who]));
    return redirect(res, `/bookings/${id}?msg=${encodeURIComponent(list.length ? `Emailed the ${names.join(', ')}.` : 'No email addresses on file to send to.')}#needs`);
  }
  if ((mm = p.match(/^\/bookings\/(\d+)\/remind$/)) && m === 'POST') {
    const id = Number(mm[1]);
    const b = db.prepare(`${BOOKING_SELECT} WHERE b.id = ?`).get(id);
    if (!b) return redirect(res, '/bookings');
    const f = await readBody(req);
    const nurse = b.nurse_id ? db.prepare('SELECT * FROM nurses WHERE id = ?').get(b.nurse_id) : null;
    const who = ['firm', 'nurse', 'client'].includes(f.to) ? f.to : '';
    const c = { firm: { email: b.requested_email, phone: b.requested_sms_at ? b.requested_phone : '' }, nurse: { email: nurse && nurse.email, phone: nurse && nurse.sms_consent_at ? nurse.phone : '' }, client: { email: b.client_email, phone: b.client_sms_ok ? b.client_phone : '' } }[who];
    const back = (t) => redirect(res, `/bookings/${id}?msg=${encodeURIComponent(t)}#needs`);
    if (!c) return back('Choose who to remind.');
    const label = { firm: 'law firm', nurse: 'nurse', client: 'client' }[who];
    if (f.channel === 'text') {
      const body = String(f.text_body || '').trim().slice(0, 480);
      if (!c.phone || !body) return back('No phone number or message to text.');
      mailer.queueText({ to: c.phone, text: body, kind: 'reminder', bookingId: id, recipient: who });
      return back(mailer.textEnabled() ? `Text sent to the ${label}.` : `Text to the ${label} saved. Texts send once Twilio is connected.`);
    }
    const body = String(f.email_body || '').trim().slice(0, 8000);
    const subject = String(f.subject || '').trim().slice(0, 200) || `Nutris: ${b.client_name}`;
    if (!c.email || !body) return back('No email address or message to send.');
    mailer.queueEmail({ to: c.email, subject, text: body, kind: 'reminder', bookingId: id, recipient: who });
    return back(mailer.enabled() ? `Email sent to the ${label}.` : `Email to the ${label} saved. It goes out once email is set up (App Password on Render).`);
  }
  // Ask nurses first: the ranked list (loaded into the Nurse tab), asking, and stopping.
  if ((mm = p.match(/^\/bookings\/(\d+)\/ask(-stop)?$/))) {
    const id = Number(mm[1]);
    const b = db.prepare('SELECT * FROM bookings WHERE id = ?').get(id);
    if (!b) return send(res, 404, V.notFound());
    if (m === 'GET' && !mm[2]) {
      const r = await offers.rank(b);
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(V.askPanel(b, r, offers.forBooking(id), appUrl(req)));
    }
    if (m === 'POST' && mm[2]) {
      offers.closeOthers(b, null, 'stopped', appUrl(req));
      logEvent(id, 'Office stopped asking nurses about this job');
      return redirect(res, `/bookings/${id}?msg=${encodeURIComponent('Stopped asking. The nurses still waiting were told it is no longer needed.')}#nurse`);
    }
    if (m === 'POST') {
      if (b.nurse_id) return redirect(res, `/bookings/${id}?msg=${encodeURIComponent('This job already has a nurse. Unassign her first if you want to ask others.')}#nurse`);
      const f = await readBody(req);
      const ids = Object.keys(f).filter((k) => /^n_\d+$/.test(k)).map((k) => Number(k.slice(2)));
      if (!ids.length) return redirect(res, `/bookings/${id}?msg=${encodeURIComponent('Tick at least one nurse to ask.')}#nurse`);
      const r = await offers.ask(b, ids, String(f.note || '').trim().slice(0, 500), appUrl(req));
      return redirect(res, `/bookings/${id}?msg=${encodeURIComponent(`Asked ${r.asked.length} nurse${r.asked.length === 1 ? '' : 's'}${r.asked.length ? ': ' + r.asked.join(', ') : ''}.${r.skipped.length ? ` Not asked (already asked, or no way to reach them): ${r.skipped.join(', ')}.` : ''} The first to say yes is assigned automatically.`)}#nurse`);
    }
  }
  if ((mm = p.match(/^\/bookings\/(\d+)(\/(assign|unassign|docs))?$/))) {
    const id = Number(mm[1]);
    const b = db.prepare(`${BOOKING_SELECT} WHERE b.id = ?`).get(id);
    if (!b) return send(res, 404, V.notFound());
    if (m === 'GET' && !mm[3]) {
      const nurse = b.nurse_id ? db.prepare('SELECT * FROM nurses WHERE id = ?').get(b.nurse_id) : null;
      const docs = db.prepare('SELECT * FROM documents WHERE booking_id = ? ORDER BY created_at').all(id);
      const notes = db.prepare(NOTE_SELECT + ' WHERE x.booking_id = ? ORDER BY x.created_at').all(id);
      db.prepare("UPDATE exam_notes SET read_at = datetime('now') WHERE booking_id = ? AND author IN ('nurse', 'firm') AND read_at IS NULL").run(id);
      V.setUnread(db.prepare("SELECT COUNT(*) c FROM exam_notes WHERE author IN ('nurse', 'firm') AND read_at IS NULL").get().c);
      const outbox = db.prepare('SELECT * FROM outbox WHERE booking_id = ? ORDER BY id DESC LIMIT 100').all(id);
      const team = db.prepare('SELECT * FROM booking_activity WHERE booking_id = ? ORDER BY id DESC').all(id);
      const items = db.prepare('SELECT * FROM invoice_items WHERE booking_id = ? ORDER BY sort, id').all(id);
      const trash = db.prepare('SELECT * FROM deleted_documents WHERE booking_id = ? ORDER BY deleted_at DESC').all(id);
      const firmLogin = b.requested_email ? db.prepare('SELECT status FROM firm_users WHERE email = ?').get(String(b.requested_email).trim().toLowerCase()) : null;
      return send(res, 200, V.bookingPage(b, nurse, candidates(b), msg, docs, notes, outbox, { team, items, trash, firmLogin }));
    }
    if (m === 'POST' && mm[3] === 'assign') {
      const f = await readBody(req);
      const n = db.prepare('SELECT * FROM nurses WHERE id = ?').get(Number(f.nurse_id));
      if (!n) return redirect(res, `/bookings/${id}`);
      const prev = db.prepare('SELECT n.id, n.name FROM bookings b JOIN nurses n ON n.id = b.nurse_id WHERE b.id = ?').get(id);
      db.prepare('UPDATE bookings SET nurse_id = ?, client_called = 0 WHERE id = ?').run(n.id, id);
      if (!prev) logEvent(id, `Nurse assigned: ${n.name}`); else if (prev.id !== n.id) logEvent(id, `Nurse changed from ${prev.name} to ${n.name}`);
      db.prepare("UPDATE job_offers SET status = 'yes', answered_at = datetime('now') WHERE booking_id = ? AND nurse_id = ? AND status = 'asked'").run(id, n.id);
      offers.closeOthers(b, n.id, 'filled', appUrl(req)); // anyone else who was asked is told it is covered
      const autoSent = auto.onAssign(id, appUrl(req));
      return redirect(res, `/bookings/${id}?msg=${encodeURIComponent(`${n.name} assigned.${autoSent ? ` ${autoSent} automatic message${autoSent > 1 ? 's' : ''} queued.` : ' Let the client know who their nurse is.'}`)}`);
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
      const prev = db.prepare('SELECT n.name FROM bookings b JOIN nurses n ON n.id = b.nurse_id WHERE b.id = ?').get(id);
      db.prepare('UPDATE bookings SET nurse_id = NULL, client_called = 0 WHERE id = ?').run(id);
      if (prev) logEvent(id, `Nurse removed: ${prev.name}`);
      return redirect(res, `/bookings/${id}?msg=${encodeURIComponent('Nurse removed.')}`);
    }
    if (m === 'POST' && !mm[3]) {
      const rawEdit = await readBody(req);
      const c = cleanBooking(rawEdit);
      if (!c.dme_date || !c.client_name || !c.state) return redirect(res, `/bookings/${id}?msg=${encodeURIComponent('Date, client name and state are required.')}`);
      const before = db.prepare('SELECT * FROM bookings WHERE id = ?').get(id);
      // The client email box is no longer on the office form: keep whatever email the job already has.
      if (before && rawEdit.client_email === undefined) c.client_email = before.client_email;
      if (before && !rawEdit.extras_form) c.extra_fees = before.extra_fees; // a save from somewhere without the extra-fee rows keeps them
      // An older fee note with words in it ("350 CX after 3 pm, was 700") is kept as typed when the amount was not changed.
      if (before && rawEdit.extras_form && before.fee && !before.fee.includes('+') && /[a-z]/i.test(before.fee) && fees.readFeeText(before.fee).base === fees.readFeeText(c.fee).base) c.fee = before.fee;
      if (before) c.client_sms_ok = before.client_sms_ok || 0; // the tick box was removed from the form: keep what was recorded
      // The office sees the automatic invoice number without its N- prefix; leaving the box blank keeps it.
      if (before && before.invoice_number === `N-${id}` && (!c.invoice_number || c.invoice_number === String(id))) c.invoice_number = before.invoice_number;
      db.prepare(`UPDATE bookings SET zip=:zip, dme_date=:dme_date, dme_time=:dme_time, law_firm=:law_firm, requested_by=:requested_by, requested_email=:requested_email, client_name=:client_name, client_phone=:client_phone,
        address=:address, city=:city, state=:state, doctor=:doctor, demand_status=:demand_status, response_status=:response_status, client_called=:client_called,
        summary_sent=:summary_sent, cancelled=:cancelled, notes=:notes, date_received=:date_received, language=:language, fee=:fee, missing_info=:missing_info,
        invoice_approved=:invoice_approved, report_received=:report_received, invoice_number=:invoice_number, client_email=:client_email, nurse_notes=:nurse_notes,
        folder_sent=:folder_sent, marked_complete=:marked_complete, nurse_paid=:nurse_paid, requested_phone=:requested_phone, client_sms_ok=:client_sms_ok, exam_type=:exam_type, attorney_name=:attorney_name, extra_fees=:extra_fees WHERE id=:id`).run({ ...c, id });
      if (before) logChanges(id, before, c);
      // Highlights on the sheet flag cells that need fixing: clear the flag on any field this save changed.
      if (before && before.cell_colors) {
        let colors = {}; try { colors = JSON.parse(before.cell_colors || '{}'); } catch (e) { colors = {}; }
        const fixed = Object.keys(colors).filter((k) => k in c && String(before[k] ?? '') !== String(c[k] ?? ''));
        if (fixed.length) { fixed.forEach((k) => delete colors[k]); db.prepare('UPDATE bookings SET cell_colors = ? WHERE id = ?').run(JSON.stringify(colors), id); }
      }
      return redirect(res, `/bookings/${id}?msg=${encodeURIComponent(`Saved.${rawEdit.make_login ? ' ' + makeLoginFromBooking(id, appUrl(req)) : ''}`)}`);
    }
  }

  // Nurses
  if (p === '/nurses' && m === 'GET') {
    const list = db.prepare(`SELECT n.*, (SELECT end_date FROM time_off o WHERE o.nurse_id = n.id AND o.start_date <= ? AND o.end_date >= ? ORDER BY end_date DESC LIMIT 1) AS away_until,
      (SELECT COUNT(*) FROM bookings b WHERE b.nurse_id = n.id AND b.cancelled = 0) AS exam_count FROM nurses n ORDER BY state, active DESC, priority, name`).all(t, t);
    return send(res, 200, V.nursesPage(list, msg));
  }
  if (p === '/nurses/new' && m === 'GET') return send(res, 200, V.nurseEditPage({}));
  if (p === '/nurses' && m === 'POST') {
    const n = cleanNurse(await readBody(req));
    if (!n.name || !n.state) return send(res, 400, V.nurseEditPage(n, 'Name and state are required.'));
    if (n.email && db.prepare('SELECT 1 FROM nurses WHERE lower(email) = ?').get(n.email)) return send(res, 400, V.nurseEditPage(n, 'Another nurse already uses that email.'));
    const nid = db.prepare(`INSERT INTO nurses (name, phone, email, state, city, zip, priority, weekly_promise, radius_miles, active, notes)
      VALUES (:name, :phone, :email, :state, :city, :zip, :priority, :weekly_promise, :radius_miles, :active, :notes)`).run(n).lastInsertRowid;
    return redirect(res, `/nurses/${nid}?msg=${encodeURIComponent('Nurse added.' + (n.email ? ' You can send her an app invite below.' : ''))}`);
  }
  // Fill in nurses' home ZIP codes, emails and phones in one sheet (needed to find the closest nurse and to ask her).
  if (p === '/nurses/contacts') {
    if (m === 'POST') {
      const f = await readBody(req);
      let changed = 0; const clash = [];
      for (const n of db.prepare('SELECT * FROM nurses').all()) {
        if (f[`zip_${n.id}`] === undefined) continue;
        const zip = /^\d{5}/.test(String(f[`zip_${n.id}`]).trim()) ? String(f[`zip_${n.id}`]).trim().slice(0, 5) : null;
        const city = String(f[`city_${n.id}`] || '').trim() || null;
        const phone = String(f[`phone_${n.id}`] || '').trim() || null;
        let email = EMAIL_RE.test(String(f[`email_${n.id}`] || '').trim()) ? String(f[`email_${n.id}`]).trim().toLowerCase() : null;
        if (email && email !== (n.email || '').toLowerCase() && db.prepare('SELECT 1 FROM nurses WHERE lower(email) = ? AND id != ?').get(email, n.id)) { clash.push(n.name); email = n.email; }
        if (zip === (n.zip || null) && city === (n.city || null) && phone === (n.phone || null) && email === (n.email || null)) continue;
        db.prepare('UPDATE nurses SET zip = ?, city = ?, phone = ?, email = ? WHERE id = ?').run(zip, city, phone, email, n.id); changed++;
      }
      return redirect(res, `/nurses/contacts?state=${encodeURIComponent(f.state || '')}&msg=${encodeURIComponent(`Saved. ${changed} nurse${changed === 1 ? '' : 's'} updated.${clash.length ? ` Email not changed for ${clash.join(', ')}: another nurse already uses it.` : ''}`)}`);
    }
    const st = STATES.includes(url.searchParams.get('state')) ? url.searchParams.get('state') : '';
    const rows = db.prepare(`SELECT id, name, state, city, zip, phone, email, (password_hash IS NOT NULL) AS in_app FROM nurses WHERE active = 1 ${st ? 'AND state = ?' : ''} ORDER BY state, name COLLATE NOCASE`).all(...(st ? [st] : []));
    const states = db.prepare('SELECT state, COUNT(*) c FROM nurses WHERE active = 1 GROUP BY state ORDER BY c DESC').all();
    return send(res, 200, V.nurseContactsPage(rows, states, st, msg));
  }
  // Priority order per state: drag to reorder, then save.
  if (p === '/nurses/order') {
    const states = db.prepare('SELECT state, COUNT(*) n FROM nurses WHERE active = 1 GROUP BY state ORDER BY state').all();
    const st = STATES.includes(url.searchParams.get('state')) ? url.searchParams.get('state') : (states.find((x) => x.state === 'CA') || states[0] || { state: 'CA' }).state;
    if (m === 'POST') {
      const f = await readBody(req);
      const ids = String(f.order || '').split(',').map(Number).filter(Boolean);
      const upd = db.prepare('UPDATE nurses SET priority = ? WHERE id = ? AND state = ?');
      db.exec('BEGIN'); ids.forEach((id, i) => upd.run(i + 1, id, st)); db.exec('COMMIT');
      return redirect(res, `/nurses/order?state=${st}&msg=${encodeURIComponent(`${st} order saved. ${ids.length} nurses ranked.`)}`);
    }
    const list = db.prepare('SELECT * FROM nurses WHERE active = 1 AND state = ? ORDER BY priority, name').all(st);
    const t2 = today();
    list.forEach((n) => { n.away = db.prepare('SELECT * FROM time_off WHERE nurse_id = ? AND end_date >= ? ORDER BY start_date LIMIT 1').get(n.id, t2); });
    return send(res, 200, V.nurseOrderPage(st, states, list, msg));
  }

  if ((mm = p.match(/^\/nurses\/(\d+)\/(timeoff|timeoff-delete|merge)$/)) && m === 'POST') {
    const id = Number(mm[1]);
    const n = db.prepare('SELECT * FROM nurses WHERE id = ?').get(id);
    if (!n) return send(res, 404, V.notFound());
    const f = await readBody(req);
    if (mm[2] === 'timeoff') {
      const okDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d || '');
      if (!okDate(f.start_date) || !okDate(f.end_date) || f.end_date < f.start_date) return redirect(res, `/nurses/${id}?msg=${encodeURIComponent('Pick a start and end date (end on or after start).')}`);
      db.prepare("INSERT INTO time_off (nurse_id, start_date, end_date, note, added_by) VALUES (?, ?, ?, ?, 'office')").run(id, f.start_date, f.end_date, (f.note || '').trim() || null);
      return redirect(res, `/nurses/${id}?msg=${encodeURIComponent('Time off added. She is skipped in the nurse list for those dates.')}`);
    }
    if (mm[2] === 'timeoff-delete') {
      db.prepare('DELETE FROM time_off WHERE id = ? AND nurse_id = ?').run(Number(f.time_off_id), id);
      return redirect(res, `/nurses/${id}?msg=${encodeURIComponent('Time off removed.')}`);
    }
    if (mm[2] === 'merge') {
      const into = db.prepare('SELECT * FROM nurses WHERE id = ?').get(Number(f.into));
      if (!into || into.id === id) return redirect(res, `/nurses/${id}?msg=${encodeURIComponent('Pick a different nurse to merge into.')}`);
      db.exec('BEGIN');
      try {
        const moved = db.prepare('UPDATE bookings SET nurse_id = ? WHERE nurse_id = ?').run(into.id, id).changes;
        db.prepare('UPDATE time_off SET nurse_id = ? WHERE nurse_id = ?').run(into.id, id);
        // Keep the target's details; fill any blanks from the merged nurse.
        db.prepare(`UPDATE nurses SET phone = COALESCE(phone, ?), city = COALESCE(city, ?), radius_miles = COALESCE(radius_miles, ?),
          notes = TRIM(COALESCE(notes, '') || CASE WHEN ? IS NOT NULL THEN char(10) || ? ELSE '' END) WHERE id = ?`)
          .run(n.phone, n.city, n.radius_miles, n.notes, n.notes, into.id);
        if (!into.email && n.email && !n.password_hash) db.prepare('UPDATE nurses SET email = ? WHERE id = ?').run(n.email, into.id);
        db.prepare('DELETE FROM nurses WHERE id = ?').run(id);
        db.exec('COMMIT');
        return redirect(res, `/nurses/${into.id}?msg=${encodeURIComponent(`Merged ${n.name} into ${into.name}. ${moved} exams moved.`)}`);
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    }
  }

  // Remove a nurse: delete for good when she has no jobs on record, otherwise make her inactive so the history stays.
  if ((mm = p.match(/^\/nurses\/(\d+)\/remove$/)) && m === 'POST') {
    const id = Number(mm[1]);
    const n = db.prepare('SELECT * FROM nurses WHERE id = ?').get(id);
    if (!n) return redirect(res, '/nurses');
    const f = await readBody(req);
    const jobs = db.prepare('SELECT COUNT(*) c FROM bookings WHERE nurse_id = ?').get(id).c;
    if (f.do === 'reactivate') { db.prepare('UPDATE nurses SET active = 1 WHERE id = ?').run(id); return redirect(res, `/nurses/${id}?msg=${encodeURIComponent(`${n.name} is active again.`)}`); }
    if (f.do === 'delete' && !jobs) {
      for (const o of db.prepare("SELECT booking_id FROM job_offers WHERE nurse_id = ? AND status = 'asked'").all(id)) logEvent(o.booking_id, `${n.name} was deleted from the nurse list, so her open job offer was withdrawn`);
      db.prepare('DELETE FROM job_offers WHERE nurse_id = ?').run(id);
      db.prepare('DELETE FROM time_off WHERE nurse_id = ?').run(id);
      db.prepare('DELETE FROM exam_notes WHERE nurse_id = ? AND booking_id NOT IN (SELECT id FROM bookings)').run(id);
      db.prepare('DELETE FROM nurses WHERE id = ?').run(id);
      return redirect(res, `/nurses?msg=${encodeURIComponent(`${n.name} was deleted.`)}`);
    }
    // Has jobs on record (or asked to): hide her everywhere and sign her out, keep the history.
    db.prepare("UPDATE job_offers SET status = 'stopped', answered_at = datetime('now') WHERE nurse_id = ? AND status = 'asked'").run(id);
    db.prepare('UPDATE nurses SET active = 0, session_version = session_version + 1 WHERE id = ?').run(id);
    return redirect(res, `/nurses/${id}?msg=${encodeURIComponent(f.do === 'delete' ? `${n.name} has ${jobs} job${jobs === 1 ? '' : 's'} on record, so she was made inactive instead of deleted.` : `${n.name} is now inactive: hidden from every list and signed out.`)}`);
  }
  if ((mm = p.match(/^\/nurses\/(\d+)\/temp$/)) && m === 'POST') {
    const id = Number(mm[1]);
    const n = db.prepare('SELECT * FROM nurses WHERE id = ?').get(id);
    if (!n) return send(res, 404, V.notFound());
    if (!n.email) return redirect(res, `/nurses/${id}?msg=${encodeURIComponent('Add her email first.')}`);
    const f = await readBody(req);
    const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
    const pw = Array.from(crypto.randomBytes(10), (x) => ABC[x % ABC.length]).join('');
    db.prepare('UPDATE nurses SET password_hash = ?, must_change = 1, temp_expires = ?, invite_token = NULL, invite_expires = NULL, session_version = session_version + 1, active = 1 WHERE id = ?')
      .run(hashPassword(pw), new Date(Date.now() + 7 * 86400000).toISOString(), id);
    const url = appUrl(req);
    if (f.email_it) mailer.queueEmail({ to: n.email, kind: 'nurse-login', subject: 'Your Nutris nurse app login',
      text: `Hi ${n.name.split(' ')[0]},\n\nHere is your login for the Nutris nurse app, where you'll see your exams, client details and directions.\n\nSign in at: ${url}/nurse/login\nEmail: ${n.email}\nTemporary password: ${pw}\n\nRight after you sign in you'll choose your own password. This temporary password works once and expires in 7 days.\n\nQuestions? Call 1-833-WE-DO-DME’s.\n\nNutris Legal Nurse Consultants` });
    const fresh = db.prepare('SELECT * FROM nurses WHERE id = ?').get(id);
    const hist = db.prepare(`${BOOKING_SELECT} WHERE b.nurse_id = ? ORDER BY b.dme_date DESC LIMIT 500`).all(id);
    const timeOff = db.prepare('SELECT * FROM time_off WHERE nurse_id = ? ORDER BY start_date DESC LIMIT 50').all(id);
    const others = db.prepare('SELECT id, name, state FROM nurses WHERE id != ? AND active = 1 ORDER BY name').all(id);
    res.setHeader('Cache-Control', 'no-store');
    return send(res, 200, V.nurseEditPage(fresh, `Login ready for ${n.name.split(' ')[0]}.`, hist, { password: pw, url, emailed: !!f.email_it }, { timeOff, others }));
  }
  if ((mm = p.match(/^\/nurses\/(\d+)\/(invite|revoke)$/)) && m === 'POST') {
    const id = Number(mm[1]);
    const n = db.prepare('SELECT * FROM nurses WHERE id = ?').get(id);
    if (!n) return send(res, 404, V.notFound());
    const hist = db.prepare(`${BOOKING_SELECT} WHERE b.nurse_id = ? ORDER BY b.dme_date DESC LIMIT 500`).all(id);
    if (mm[2] === 'revoke') {
      db.prepare('UPDATE nurses SET password_hash = NULL, must_change = 0, temp_expires = NULL, invite_token = NULL, invite_expires = NULL, session_version = session_version + 1 WHERE id = ?').run(id);
      return redirect(res, `/nurses/${id}?msg=${encodeURIComponent('App login turned off. She has been signed out.')}`);
    }
    if (!n.email) return redirect(res, `/nurses/${id}?msg=${encodeURIComponent('Add her email first.')}`);
    const token = crypto.randomBytes(24).toString('base64url');
    db.prepare('UPDATE nurses SET invite_token = ?, invite_expires = ? WHERE id = ?').run(sha(token), new Date(Date.now() + 7 * 86400000).toISOString(), id);
    const base = `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}`;
    const fresh = db.prepare('SELECT * FROM nurses WHERE id = ?').get(id);
    return send(res, 200, V.nurseEditPage(fresh, 'Invite link ready. Text or copy it below. It is only shown now.', hist, `${base}/nurse/invite/${token}`));
  }
  if ((mm = p.match(/^\/nurses\/(\d+)$/))) {
    const id = Number(mm[1]);
    const n = db.prepare('SELECT * FROM nurses WHERE id = ?').get(id);
    if (!n) return send(res, 404, V.notFound());
    const hist = db.prepare(`${BOOKING_SELECT} WHERE b.nurse_id = ? ORDER BY b.dme_date DESC LIMIT 500`).all(id);
    if (m === 'GET') {
      const timeOff = db.prepare('SELECT * FROM time_off WHERE nurse_id = ? ORDER BY start_date DESC LIMIT 50').all(id);
      const others = db.prepare('SELECT id, name, state FROM nurses WHERE id != ? ORDER BY name').all(id);
      return send(res, 200, V.nurseEditPage(n, msg, hist, '', { timeOff, others }));
    }
    if (m === 'POST') {
      const c = cleanNurse(await readBody(req));
      if (!c.name || !c.state) return send(res, 400, V.nurseEditPage({ ...c, id }, 'Name and state are required.'));
      if (c.email && db.prepare('SELECT 1 FROM nurses WHERE lower(email) = ? AND id != ?').get(c.email, id)) return send(res, 400, V.nurseEditPage({ ...n, ...c, id }, 'Another nurse already uses that email.', hist));
      // Changing her email or turning her off signs her out.
      const bump = (c.email || '') !== (n.email || '') || (!c.active && n.active) ? 1 : 0;
      db.prepare(`UPDATE nurses SET name=:name, phone=:phone, email=:email, state=:state, city=:city, zip=:zip, priority=:priority, weekly_promise=:weekly_promise,
        radius_miles=:radius_miles, active=:active, notes=:notes, session_version = session_version + :bump WHERE id=:id`).run({ ...c, id, bump });
      return redirect(res, `/nurses/${id}?msg=Saved.`);
    }
  }

  // Law firms and their booking links
  const base = `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host}`;
  const firmsPageHtml = (note, temp = null, v = {}) => {
    const firms = db.prepare('SELECT * FROM firms WHERE active = 1 OR is_general = 0 ORDER BY is_general DESC, name').all();
    const users = db.prepare("SELECT u.*, f.name AS firm FROM firm_users u LEFT JOIN firms f ON f.id = u.firm_id WHERE u.status != 'declined' ORDER BY u.status = 'pending' DESC, u.created_at DESC").all();
    return V.firmsPage(firms, base, note, accountsHtml() + FV.firmUsersCard(users, firms.filter((x) => !x.is_general && x.active), temp, v));
  };
  if (p === '/firms' && m === 'GET') return send(res, 200, firmsPageHtml(msg));
  // The office makes every law firm login: active right away, with a one-time temporary password.
  if (p === '/firms/users' && m === 'POST') {
    const f = withNames(await readBody(req));
    const v = { firm_id: f.firm_id, firm_name: String(f.firm_name || '').trim().slice(0, 160), name: String(f.name || '').trim().slice(0, 120), email: String(f.email || '').trim().toLowerCase().slice(0, 200) };
    const bad = (t) => send(res, 400, firmsPageHtml('', null, { ...v, error: t }));
    if (!v.name || !EMAIL_RE.test(v.email)) return bad("Type the person's name and a valid email.");
    if (db.prepare('SELECT 1 FROM firm_users WHERE email = ?').get(v.email)) return bad('There is already a login for that email. Use "New temp password" in the list below.');
    let firm = v.firm_id !== 'new' ? db.prepare('SELECT * FROM firms WHERE id = ? AND is_general = 0').get(Number(v.firm_id)) : null;
    if (!firm) {
      if (!v.firm_name) return bad('Pick the law firm, or type the new firm name.');
      firm = db.prepare('SELECT * FROM firms WHERE lower(name) = lower(?) AND is_general = 0').get(v.firm_name);
      if (!firm) firm = db.prepare('SELECT * FROM firms WHERE id = ?').get(db.prepare('INSERT INTO firms (name, contact_name, email, token) VALUES (?, ?, ?, ?)').run(v.firm_name, v.name, v.email, db.newToken()).lastInsertRowid);
    }
    const pw = tempPassword();
    const id = db.prepare("INSERT INTO firm_users (firm_id, name, email, firm_name, password_hash, status, must_change, temp_expires) VALUES (?, ?, ?, ?, ?, 'active', 1, ?)")
      .run(firm.id, v.name, v.email, firm.name, hashPassword(pw), new Date(Date.now() + 7 * 86400000).toISOString()).lastInsertRowid;
    db.prepare('UPDATE bookings SET firm_id = ? WHERE firm_id IS NULL AND lower(requested_email) = lower(?)').run(firm.id, v.email);
    if (f.email_it) firmLoginEmail(v, firm.name, pw, appUrl(req));
    res.setHeader('Cache-Control', 'no-store');
    return send(res, 200, firmsPageHtml('', { name: v.name, email: v.email, pw, emailed: !!f.email_it }));
  }
  if (p === '/dispatch' && m === 'GET') {
    const view = ['day', 'week', '2w', 'month'].includes(url.searchParams.get('v')) ? url.searchParams.get('v') : 'day';
    const qd = url.searchParams.get('d') || '';
    const date = /^\d{4}-\d{2}-\d{2}$/.test(qd) ? qd : today();
    const [from, to] = require('./lib/dispatch').rangeFor(view, date);
    const rows = db.prepare(`${BOOKING_SELECT} WHERE b.dme_date BETWEEN ? AND ? ORDER BY b.dme_date, b.dme_time`).all(from, to);
    const nurses = db.prepare('SELECT id, name, state FROM nurses WHERE active = 1 ORDER BY state, name').all();
    const jobs = db.prepare(`${BOOKING_SELECT} WHERE b.nurse_id IS NULL AND b.cancelled = 0 AND b.dme_date >= ? ORDER BY b.dme_date, b.dme_time LIMIT 300`).all(today());
    const nq = url.searchParams.get('n');
    const shown = nq ? new Set(nq === 'none' ? [] : nq.split(',').map(Number).filter((x) => !Number.isNaN(x))) : null;
    const away = view === 'day' ? db.prepare('SELECT o.*, n.name FROM time_off o JOIN nurses n ON n.id = o.nurse_id WHERE o.start_date <= ? AND o.end_date >= ? ORDER BY n.name').all(date, date) : [];
    return send(res, 200, require('./lib/dispatch').dispatchPage({ view, date, rows, nurses, jobs, shown, away }));
  }
  // ---------- test copy only: made-up data and the automatic rehearsal ----------
  if (testdata.ON && p.startsWith('/test')) {
    testdata.register({ insertBooking, saveDoc, hashPassword, makeSession, logEvent, PORT });
    if (p === '/test' && m === 'GET') return send(res, 200, V.testPage(testdata.counts(), testdata.testPassword(), msg));
    if (p === '/test/generate' && m === 'POST') {
      const f = await readBody(req);
      const n = (v, d, max) => Math.max(0, Math.min(max, Number.parseInt(v, 10) || d));
      const made = testdata.generate({ firms: n(f.firms, 20, 200), nurses: n(f.nurses, 60, 1000), bookings: n(f.bookings, 300, 5000) });
      return redirect(res, `/test?msg=${encodeURIComponent(`Added ${made.bookings} jobs, ${made.nurses} nurses, ${made.firms} law firms and ${made.documents} documents (fake letters, summaries and audio).`)}`);
    }
    if (p === '/test/wipe' && m === 'POST') { testdata.wipe(); return redirect(res, `/test?msg=${encodeURIComponent('Everything was erased. The test copy is empty again.')}`); }
    if (p === '/test/rehearse' && m === 'POST') {
      const t0 = Date.now();
      let steps; try { steps = await testdata.rehearse(); } catch (e) { steps = [{ who: 'Rehearsal', label: 'The rehearsal stopped with an error', ok: false, status: '', ms: 0, note: e.message }]; }
      return send(res, 200, V.testPage(testdata.counts(), testdata.testPassword(), '', { steps, took: Date.now() - t0 }));
    }
  }
  // ---------- backups (office) ----------
  if (p === '/backup' && m === 'GET') {
    const d = db.prepare('SELECT COUNT(*) c, COALESCE(SUM(size), 0) b FROM documents').get();
    const v = db.prepare('SELECT COUNT(*) c, COALESCE(SUM(size), 0) b FROM videos WHERE stored IS NOT NULL').get();
    return send(res, 200, V.backupPage(backup.list(), msg, { docCount: d.c + v.c, docBytes: d.b + v.b }));
  }
  if (p === '/backup/now' && m === 'POST') { backup.make(); return redirect(res, `/backup?msg=${encodeURIComponent('A fresh copy was saved.')}`); }
  if ((p === '/backup/db' || (mm = p.match(/^\/backup\/file\/(nutris-\d{4}-\d{2}-\d{2}\.db)$/))) && m === 'GET') {
    const file = p === '/backup/db' ? backup.make() : path.join(backup.DIR, mm[1]);
    if (!fs.existsSync(file)) return send(res, 404, V.notFound());
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': fs.statSync(file).size, 'Content-Disposition': `attachment; filename="${path.basename(file)}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    return fs.createReadStream(file).pipe(res);
  }
  if (p === '/backup/all.zip' && m === 'GET') {
    const dbFile = backup.make();
    const entries = [{ name: path.basename(dbFile), path: dbFile },
      ...db.prepare('SELECT stored FROM documents').all().map((d) => ({ name: `files_${d.stored}`, path: path.join(db.DOCS_DIR, path.basename(d.stored)) })),
      ...db.prepare('SELECT stored FROM deleted_documents').all().map((d) => ({ name: `files_${d.stored}`, path: path.join(db.DOCS_DIR, path.basename(d.stored)) })),
      ...db.prepare('SELECT stored FROM videos WHERE stored IS NOT NULL').all().map((d) => ({ name: `files_${d.stored}`, path: path.join(db.DOCS_DIR, path.basename(d.stored)) }))];
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="nutris-backup-${today()}.zip"`, 'Cache-Control': 'no-store' });
    return require('./lib/zip').streamZip(res, entries);
  }
  // ---------- video library (office) ----------
  if (p === '/videos' && m === 'GET') return send(res, 200, V.videosPage(db.prepare('SELECT * FROM videos ORDER BY created_at DESC, id DESC').all(), msg));
  if (p === '/videos' && m === 'POST') {
    const list = () => db.prepare('SELECT * FROM videos ORDER BY created_at DESC, id DESC').all();
    let parsed;
    try { parsed = parseMultipart(await readRaw(req, STAFF_FILE_MAX + MB), req.headers['content-type']); }
    catch (e) { return send(res, 400, V.videosPage(list(), '', { error: 'That file is too large. The limit is 150 MB. For longer videos, upload to YouTube, Vimeo or Loom and paste the link.' })); }
    const f = parsed.fields, file = parsed.files.file;
    const v = { title: String(f.title || '').trim().slice(0, 140), url: String(f.url || '').trim().slice(0, 500), note: String(f.note || '').trim().slice(0, 400), audience: ['both', 'nurse', 'firm', 'office'].includes(f.audience) ? f.audience : 'both' };
    const bad = (t) => send(res, 400, V.videosPage(list(), '', { ...v, error: t }));
    if (!v.title) return bad('Give the video a title.');
    const hasFile = file && file.data.length;
    if (!hasFile && !v.url) return bad('Paste a link or drop in a video file.');
    if (v.url && !/^https:\/\/[^\s<>"']+$/.test(v.url)) return bad('The link must start with https://');
    if (hasFile) {
      const ext = fileExt(file.filename);
      if (!['mp4', 'mov', 'm4v', 'webm'].includes(ext)) return bad('That file type is not supported. Use an MP4 or MOV video.');
      const stored = `video-${crypto.randomBytes(12).toString('hex')}.${ext}`;
      fs.writeFileSync(path.join(db.DOCS_DIR, stored), file.data);
      db.prepare('INSERT INTO videos (title, note, url, stored, filename, size, audience) VALUES (?, ?, NULL, ?, ?, ?, ?)').run(v.title, v.note || null, stored, path.basename(file.filename).replace(/[^\w.\- ()]/g, '_').slice(-120), file.data.length, v.audience);
    } else {
      db.prepare('INSERT INTO videos (title, note, url, audience) VALUES (?, ?, ?, ?)').run(v.title, v.note || null, v.url, v.audience);
    }
    return redirect(res, `/videos?msg=${encodeURIComponent(`"${v.title}" added to the library.`)}`);
  }
  if ((mm = p.match(/^\/videos\/(\d+)\/delete$/)) && m === 'POST') {
    const x = db.prepare('SELECT * FROM videos WHERE id = ?').get(Number(mm[1]));
    if (x) {
      db.prepare('DELETE FROM videos WHERE id = ?').run(x.id);
      if (x.stored) { try { fs.unlinkSync(path.join(db.DOCS_DIR, path.basename(x.stored))); } catch (e) { /* already gone */ } }
    }
    return redirect(res, `/videos?msg=${encodeURIComponent(x ? `"${x.title}" removed.` : 'Video not found.')}`);
  }
  if ((mm = p.match(/^\/videos\/file\/(\d+)$/)) && m === 'GET') return streamVideo(req, res, db.prepare('SELECT * FROM videos WHERE id = ?').get(Number(mm[1])));
  // Shows a sample of one automatic email (made-up people) exactly as the recipient sees it.
  if (p === '/automations/preview' && m === 'GET') {
    const pv = auto.preview(String(url.searchParams.get('rule') || ''), appUrl(req));
    if (!pv) return redirect(res, '/automations');
    const who = { firm: 'the law firm', nurse: 'the nurse', client: 'the client' }[pv.who];
    const bar = `<div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;background:#16212B;color:#fff;padding:12px 18px;font-size:14px;">Sample of the email to <strong>${who}</strong> (made-up people) · Subject: <strong>${pv.subject.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</strong><div style="color:#9FD9F3;font-size:12px;margin-top:4px;">Text version: ${pv.text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</div></div>`;
    return send(res, 200, pv.html.replace('<body style="margin:0;padding:0;background:#EEF2F5;">', '<body style="margin:0;padding:0;background:#EEF2F5;">' + bar));
  }
  // ---------- Connect Gmail (office only): send as the office mailbox and read replies, by a one-time Google sign-in ----------
  if (p === '/gmail/connect' && m === 'GET') return redirect(res, gmail.configured() ? gmail.authUrl(appUrl(req)) : '/automations');
  if (p === '/gmail/callback' && m === 'GET') {
    if (url.searchParams.get('error')) return redirect(res, '/automations?msg=' + encodeURIComponent('Gmail was not connected: the request was declined on Google\'s screen.'));
    try {
      const who = await gmail.finishConnect(url.searchParams.get('code') || '', url.searchParams.get('state') || '', appUrl(req), mailer.FROM_EMAIL);
      return redirect(res, '/automations?msg=' + encodeURIComponent(`Gmail connected as ${who}. Press Send a test email to confirm.`));
    } catch (e) { return redirect(res, '/automations?msg=' + encodeURIComponent(e.message)); }
  }
  if (p === '/gmail/disconnect' && m === 'POST') { gmail.disconnect(); return redirect(res, '/automations?msg=' + encodeURIComponent('Gmail disconnected. Emails will not send until it is connected again.')); }
  if (p === '/gmail/check' && m === 'POST') {
    try { const r = await gmail.check(); return redirect(res, '/automations?msg=' + encodeURIComponent(`Checked the inbox for replies: ${r.found} new.`)); }
    catch (e) { return redirect(res, '/automations?msg=' + encodeURIComponent('Could not check Gmail: ' + e.message)); }
  }
  // Send one test email right now and show exactly what the mail server answered.
  if (p === '/automations/test-email' && m === 'POST') {
    if (!mailer.enabled()) return redirect(res, '/automations?msg=' + encodeURIComponent('Email is not connected yet. Use Connect Gmail on this page.'));
    const f = await readBody(req);
    const to = EMAIL_RE.test(String(f.to || '').trim()) ? String(f.to).trim() : V.OFFICE_EMAIL;
    try {
      await mailer.sendNow({ to, subject: 'Nutris test email', text: `This is a test email from the Nutris app.\n\nIf you are reading this, email sending works.\n\nThank you,\nNutris` });
      return redirect(res, '/automations?msg=' + encodeURIComponent(`Test email sent to ${to}. Check that inbox (and its spam folder).`));
    } catch (e) {
      const raw = String(e.message || e);
      const hint = /535|Username and Password|BadCredentials|not accepted/i.test(raw) ? ' This means Gmail rejected the sign-in: the app password in Render (SMTP_PASS) is wrong or was revoked. Create a new app password for the WeDoDMEs Google account and put it in Render.'
        : /534|Application-specific password|InvalidSecondFactor/i.test(raw) ? ' Gmail wants an app password: turn on 2-Step Verification for the WeDoDMEs account, create an app password, and put it in Render as SMTP_PASS.'
        : /timed out|ETIMEDOUT|ECONNREFUSED|ENOTFOUND|EAI_AGAIN/i.test(raw) ? ' The app could not reach the mail server at all. That is a connection problem between Render and Gmail, not the password.'
        : /550|553|5\.7\.1|relay|Sender address rejected/i.test(raw) ? ' Gmail refused the sender or recipient address. Check that OFFICE_EMAIL in Render is the same account the app password belongs to.' : '';
      return redirect(res, '/automations?msg=' + encodeURIComponent(`Test email FAILED. The mail server said: ${raw.slice(0, 220)}.${hint}`));
    }
  }
  if (p === '/automations/test-text' && m === 'POST') {
    const f = await readBody(req);
    const to = mailer.e164(f.phone);
    if (!to) return redirect(res, `/automations?msg=${encodeURIComponent('Type a 10-digit mobile number.')}`);
    mailer.queueText({ to: f.phone, kind: 'test', text: 'Nutris test: texting from the Nutris app is working. Reply STOP to opt out.' });
    return redirect(res, `/automations?msg=${encodeURIComponent(mailer.textEnabled() ? `Test text sent to ${f.phone}. Check the phone, then All emails & texts for its status.` : 'Twilio is not connected yet, so the test text was saved, not sent.')}`);
  }
  if (p === '/automations') {
    if (m === 'POST') {
      const f = await readBody(req);
      if (f.auto_on && !auto.getSettings().on) auto.setSetting('auto_since', new Date().toISOString().slice(0, 19).replace('T', ' '));
      auto.setSetting('auto_on', f.auto_on ? 1 : 0);
      auto.setSetting('auto_test', f.auto_test ? 1 : 0);
      auto.RULES.forEach((r) => auto.setSetting('rule_' + r.key, f['rule_' + r.key] ? 1 : 0));
      let note = 'Saved.';
      if (f.run) { const n = auto.runTimed(appUrl(req), true); note = `Saved. Ran the timed rules: ${n} message${n === 1 ? '' : 's'} queued.`; }
      return redirect(res, `/automations?msg=${encodeURIComponent(note)}`);
    }
    const recent = db.prepare("SELECT * FROM outbox WHERE kind = 'auto' ORDER BY id DESC LIMIT 100").all();
    return send(res, 200, FV.automationsPage(auto.getSettings(), auto.RULES, recent, mailer.enabled(), msg, { textOn: mailer.textEnabled(), hook: `${appUrl(req)}/twilio/inbound`, gm: gmail.status(), gmRedirect: gmail.redirectUri(appUrl(req)), via: mailer.via(), office: mailer.FROM_EMAIL }));
  }
  // Messages: every conversation with nurses and law firms in one place, plus a box to start a new one.
  if (p === '/messages' && m === 'GET') {
    const notes = db.prepare(`SELECT x.*, b.client_name, b.dme_date, b.law_firm, n.name AS nurse_name FROM exam_notes x JOIN bookings b ON b.id = x.booking_id LEFT JOIN nurses n ON n.id = b.nurse_id
      WHERE x.created_at >= datetime('now', '-90 days') ORDER BY x.created_at`).all();
    const threads = new Map();
    for (const x of notes) {
      const k = `${x.booking_id}:${x.party || 'nurse'}`;
      if (!threads.has(k)) threads.set(k, { id: x.booking_id, party: x.party || 'nurse', client: x.client_name, date: x.dme_date, who: (x.party === 'firm' ? x.law_firm : x.nurse_name) || (x.party === 'firm' ? 'Law firm' : 'Nurse'), list: [], unread: 0 });
      const th = threads.get(k); th.list.push(x); th.last = x.created_at;
      if (x.author !== 'office' && !x.read_at) th.unread++;
    }
    const people = db.prepare(`SELECT b.id, b.client_name, b.dme_date, b.law_firm, b.requested_by, b.nurse_id, b.firm_id, b.firm_user_id, n.name AS nurse_name, (n.email IS NOT NULL AND n.email <> '') AS nurse_on_app,
      (b.requested_email IS NOT NULL AND b.requested_email <> '' OR EXISTS(SELECT 1 FROM firm_users u WHERE u.status = 'active' AND (u.id = b.firm_user_id OR (u.firm_id IS NOT NULL AND u.firm_id = b.firm_id)))) AS firm_on_app
      FROM bookings b LEFT JOIN nurses n ON n.id = b.nurse_id WHERE b.cancelled = 0 AND b.dme_date BETWEEN ? AND ? ORDER BY b.dme_date, b.dme_time`).all(addDays(t, -30), addDays(t, 60));
    return send(res, 200, FV.messagesPage([...threads.values()].sort((a, z) => (z.unread ? 1 : 0) - (a.unread ? 1 : 0) || String(z.last).localeCompare(String(a.last))), people, msg));
  }
  if ((mm = p.match(/^\/messages\/read\/(\d+)\/(nurse|firm)$/)) && m === 'POST') {
    db.prepare("UPDATE exam_notes SET read_at = datetime('now') WHERE booking_id = ? AND party = ? AND author <> 'office' AND read_at IS NULL").run(Number(mm[1]), mm[2]);
    return redirect(res, '/messages');
  }
  // Texts sent from the office's own phone: nurses, law firms and clients.
  if (p === '/texts' && m === 'GET') return send(res, 200, FV.textsPage(textGroups(t, appUrl(req)), msg));
  if (p === '/texts/done' && m === 'POST') {
    const f = await readBody(req);
    const g = textGroups(t, appUrl(req)).find((x) => x.key === f.key);
    if (!g) return redirect(res, '/texts');
    db.prepare('INSERT INTO texts_sent (who_key, day, body) VALUES (?, ?, ?)').run(g.key, t, g.text);
    const who = { nurse: 'nurse', firm: 'law firm', client: 'client' }[g.kind];
    for (const i of g.items) logEvent(i.id, `Office texted the ${who} (${g.name}) about: ${i.need.join(', ')}`);
    return redirect(res, '/texts?msg=' + encodeURIComponent(`Marked as texted: ${g.name}`));
  }
  if (p === '/emails' && m === 'GET') return send(res, 200, FV.outboxPage(db.prepare('SELECT * FROM outbox ORDER BY id DESC LIMIT 300').all(), mailer.enabled()));
  if ((mm = p.match(/^\/accounts\/(firm|nurse)\/(\d+)$/)) && m === 'POST') {
    const f = await readBody(req);
    const id = Number(mm[2]);
    const back = (text) => redirect(res, `${f.back === 'today' ? '/' : '/firms'}?msg=${encodeURIComponent(text)}`);
    if (mm[1] === 'firm') {
      const u = db.prepare('SELECT * FROM firm_users WHERE id = ?').get(id);
      if (!u) return back('Account not found.');
      if (f.do === 'decline') { db.prepare("UPDATE firm_users SET status = 'declined', session_version = session_version + 1 WHERE id = ?").run(id); return back(`Declined ${u.email}.`); }
      if (f.do === 'off') { db.prepare("UPDATE firm_users SET status = 'off', session_version = session_version + 1 WHERE id = ?").run(id); return back(`Turned off ${u.email}. They are signed out.`); }
      if (f.do === 'temp') {
        const pw = tempPassword();
        db.prepare("UPDATE firm_users SET password_hash = ?, must_change = 1, temp_expires = ?, session_version = session_version + 1 WHERE id = ?").run(hashPassword(pw), new Date(Date.now() + 7 * 86400000).toISOString(), id);
        firmLoginEmail(u, db.prepare('SELECT name FROM firms WHERE id = ?').get(u.firm_id)?.name || u.firm_name, pw, appUrl(req));
        res.setHeader('Cache-Control', 'no-store');
        return send(res, 200, firmsPageHtml('', { name: u.name, email: u.email, pw, emailed: true }));
      }
      if (f.do === 'approve') {
        let firmId = Number(f.firm_id);
        if (f.firm_id === 'new' || !db.prepare('SELECT 1 FROM firms WHERE id = ? AND is_general = 0').get(firmId)) {
          firmId = db.prepare('INSERT INTO firms (name, contact_name, email, phone, token) VALUES (?, ?, ?, ?, ?)').run(u.firm_name || u.name, u.name, u.email, u.phone, db.newToken()).lastInsertRowid;
        }
        db.prepare("UPDATE firm_users SET status = 'active', firm_id = ? WHERE id = ?").run(firmId, id);
        db.prepare('UPDATE bookings SET firm_id = ? WHERE firm_id IS NULL AND (firm_user_id = ? OR lower(requested_email) = lower(?))').run(firmId, id, u.email);
        const firm = db.prepare('SELECT name FROM firms WHERE id = ?').get(firmId);
        mailer.queueEmail({ to: u.email, kind: 'account-approved', subject: 'Your Nutris account is ready',
          text: `Hi ${u.name.split(' ')[0]},\n\nYour Nutris account for ${firm.name} is confirmed. Sign in to book nurses, track every exam and upload letters:\n${appUrl(req)}/firm/login\n\nQuestions? Call 1-833-WE-DO-DME’s or reply to this email.\n\nNutris Legal Nurse Consultants` });
        return back(`Approved ${u.email} for ${firm.name}.`);
      }
    } else {
      const sgn = db.prepare("SELECT * FROM nurse_signups WHERE id = ? AND status = 'pending'").get(id);
      if (!sgn) return back('Sign-up not found.');
      if (f.do === 'decline') { db.prepare("UPDATE nurse_signups SET status = 'declined' WHERE id = ?").run(id); return back(`Declined ${sgn.email}.`); }
      if (f.do === 'approve') {
        if (db.prepare('SELECT 1 FROM nurses WHERE lower(email) = ? AND password_hash IS NOT NULL').get(sgn.email)) return back(`${sgn.email} already has a nurse login.`);
        let nid = Number(f.nurse_id);
        const existing = f.nurse_id !== 'new' && db.prepare('SELECT * FROM nurses WHERE id = ? AND password_hash IS NULL').get(nid);
        if (existing) {
          db.prepare("UPDATE nurses SET email = ?, phone = COALESCE(NULLIF(phone, ''), ?), password_hash = ?, session_version = session_version + 1, invite_token = NULL, invite_expires = NULL, active = 1 WHERE id = ?").run(sgn.email, sgn.phone, sgn.password_hash, nid);
        } else {
          nid = db.prepare('INSERT INTO nurses (name, phone, state, email, password_hash) VALUES (?, ?, ?, ?, ?)').run(sgn.name, sgn.phone, sgn.state, sgn.email, sgn.password_hash).lastInsertRowid;
        }
        if (sgn.sms_consent) db.prepare("UPDATE nurses SET sms_consent_at = datetime('now') WHERE id = ?").run(nid);
        db.prepare("UPDATE nurse_signups SET status = 'approved' WHERE id = ?").run(id);
        const n = db.prepare('SELECT name FROM nurses WHERE id = ?').get(nid);
        mailer.queueEmail({ to: sgn.email, kind: 'nurse-approved', subject: 'Your Nutris nurse account is ready',
          text: `Hi ${sgn.name.split(' ')[0]},\n\nYour Nutris nurse account is confirmed. Sign in to see your exams, client details and directions:\n${appUrl(req)}/nurse/login\n\nQuestions? Call 1-833-WE-DO-DME’s.\n\nNutris Legal Nurse Consultants` });
        return back(`Approved ${sgn.email} as ${n.name}.`);
      }
    }
    return back('Nothing changed.');
  }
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
      const willExist = new Set([...nurseByName.keys(), ...good.map((i) => (i.nurse || '').toLowerCase())]);
      parsed.items.filter((i) => i.availability).forEach((i) => {
        i.awayKnown = !!(i.away_nurse && i.away_start && i.away_end && willExist.has(i.away_nurse.toLowerCase()));
        i.problem = i.awayKnown ? `Time off: ${i.away_nurse}` : (i.away_nurse ? `Unknown nurse "${i.away_nurse}"` : 'Availability note');
      });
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
          const r = db.prepare('INSERT INTO nurses (name, state, priority, weekly_promise, active, notes) VALUES (?, ?, 99, 0, 1, ?)').run(name, st, 'Added from the jobs spreadsheet. Add phone and priority.');
          nurseByName.set(name.toLowerCase(), Number(r.lastInsertRowid));
        }
        for (const i of parsed.items.filter((x) => x.availability && x.awayKnown)) {
          const nid = nurseByName.get(i.away_nurse.toLowerCase());
          if (nid && !db.prepare('SELECT 1 FROM time_off WHERE nurse_id = ? AND start_date = ? AND end_date = ?').get(nid, i.away_start, i.away_end)) {
            db.prepare("INSERT INTO time_off (nurse_id, start_date, end_date, note, added_by) VALUES (?, ?, ?, ?, 'import')").run(nid, i.away_start, i.away_end, i.away_note);
          }
        }
        for (const i of good) {
          insertBooking({ ...i, firm_id: i.law_firm ? firmByName.get(i.law_firm.toLowerCase()) : null, nurse_id: i.nurse ? nurseByName.get(i.nurse.toLowerCase()) : null,
            client_called: i.dme_date < t ? 1 : 0, summary_sent: i.report_received, source: 'import' });
        }
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
      return redirect(res, `/bookings?show=all&msg=${encodeURIComponent(`${good.length} jobs added, with ${newFirms.length} new law firms and ${newNurses.length} new nurses.`)}`);
    }
  }

  // Document download (signed-in staff only)
  if ((mm = p.match(/^\/docs\/(\d+)$/)) && m === 'GET') {
    const d = db.prepare('SELECT * FROM documents WHERE id = ?').get(Number(mm[1]));
    const file = d && path.join(db.DOCS_DIR, path.basename(d.stored));
    if (!d || !fs.existsSync(file)) return send(res, 404, V.notFound());
    // Photos can be shown inside the app; everything else downloads.
    const VIEW = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', pdf: 'application/pdf', txt: 'text/plain; charset=utf-8',
      mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', aac: 'audio/aac', ogg: 'audio/ogg', mp4: 'video/mp4', mov: 'video/quicktime' };
    const ext = String(d.filename).split('.').pop().toLowerCase();
    if (url.searchParams.get('view') && VIEW[ext]) {
      const size = fs.statSync(file).size;
      const head = { 'Content-Type': VIEW[ext], 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, max-age=3600', 'Accept-Ranges': 'bytes',
        'Content-Disposition': `inline; filename="${encodeURIComponent(d.filename)}"` };
      if (ext !== 'pdf') head['Content-Security-Policy'] = "default-src 'none'; media-src 'self'; img-src 'self'; style-src 'unsafe-inline'";
      // Audio and video players ask for a byte range so they can skip around.
      const rg = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
      if (rg && (rg[1] || rg[2])) {
        let start = rg[1] ? Number(rg[1]) : Math.max(0, size - Number(rg[2]));
        let end = rg[1] && rg[2] ? Math.min(Number(rg[2]), size - 1) : size - 1;
        if (start >= size || start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
        res.writeHead(206, { ...head, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
        return fs.createReadStream(file, { start, end }).pipe(res);
      }
      res.writeHead(200, { ...head, 'Content-Length': size });
      return fs.createReadStream(file).pipe(res);
    }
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
      ['invoice_approved', 'Invoice approved'], ['report_received', 'Report & audio received'], ['invoice_number', 'Invoice #'],
      ['folder_sent', 'Folder sent'], ['marked_complete', 'Marked complete'], ['nurse_paid', 'Nurse paid']];
    const lines = [cols.map((c) => c[1]).join(',')].concat(rows.map((r) => cols.map(([k]) => csvCell(
      ['client_called', 'summary_sent', 'cancelled', 'invoice_approved', 'report_received', 'folder_sent', 'marked_complete', 'nurse_paid'].includes(k) ? (r[k] ? 'TRUE' : 'FALSE') : r[k])).join(',')));
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="nutris-bookings-${t}.csv"` });
    return res.end(lines.join('\n'));
  }

  return send(res, 404, V.notFound());
}

backup.start();
xero.register({ logEvent, feeNumber: V.feeNumber });
offers.register({ logEvent, emit: (e) => live.emit(e), mailer, onAssign: (id, base) => auto.onAssign(id, base), candidates, officeEmail: V.OFFICE_EMAIL });
// A reply to one of our emails arrives in the office inbox: put it in the same conversation in the app.
gmail.register({ onReply({ bookingId, from, fromName, text }) {
  const b = db.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
  if (!b) return;
  const nurse = b.nurse_id ? db.prepare('SELECT * FROM nurses WHERE id = ?').get(b.nurse_id) : null;
  const firmUser = db.prepare("SELECT * FROM firm_users WHERE lower(email) = ? AND (id = ? OR (firm_id IS NOT NULL AND firm_id = ?))").get(from, b.firm_user_id || 0, b.firm_id || 0);
  if (nurse && String(nurse.email || '').toLowerCase() === from) {
    db.prepare("INSERT INTO exam_notes (booking_id, nurse_id, author, body, party) VALUES (?, ?, 'nurse', ?, 'nurse')").run(b.id, nurse.id, text);
    logEvent(b.id, `Nurse (${nurse.name}) replied by email`);
    live.emit({ t: 'msg', b: b.id, from: nurse.name, about: b.client_name || '', at: 'activity' });
  } else if (firmUser || String(b.requested_email || '').toLowerCase() === from) {
    const name = (firmUser && firmUser.name) || b.requested_by || fromName || from;
    db.prepare("INSERT INTO exam_notes (booking_id, nurse_id, author, body, party) VALUES (?, NULL, 'firm', ?, 'firm')").run(b.id, `${name}: ${text}`);
    logEvent(b.id, `Law firm (${name}) replied by email`);
    live.emit({ t: 'msg', b: b.id, from: b.law_firm || name, about: b.client_name || '', at: 'activity' });
  } else {
    // Someone else answered (for example the client): the office sees it in Job Notes, nobody else does.
    logEvent(b.id, `Email reply from ${fromName || from} <${from}>: ${text.slice(0, 1500)}`);
    live.emit({ t: 'msg', b: b.id, from: fromName || from, about: b.client_name || '', at: 'activity' });
  }
} });
gmail.start();
xero.start();
db.learnDoctors();
db.learnPeople();
addr.learn();
auto.start(process.env.APP_URL || 'https://nutris-app.onrender.com');
// After any change is saved (by the office, a nurse, a law firm or the public booking form), tell every open office page.
const LIVE_SKIP = /^\/(login|logout|live|help\/ask|twilio\/inbound|nurse\/login|nurse\/password|firm\/login|firm\/password|automations\/test-text)$/;
http.createServer((req, res) => {
  if (req.method === 'POST') {
    res.on('finish', () => {
      const path0 = String(req.url || '').split('?')[0];
      if (res.statusCode >= 400 || res.liveDone || LIVE_SKIP.test(path0)) return;
      const mb = path0.match(/^\/(?:bookings|nurse\/b|firm\/b)\/(\d+)/);
      live.emit({ t: 'change', b: mb ? Number(mb[1]) : null });
    });
  }
  let viewerTz = ''; try { viewerTz = decodeURIComponent(parseCookies(req).tz || ''); } catch (e) { viewerTz = ''; }
  require('./lib/util').withTZ(viewerTz, () => handle(req, res)).catch((err) => {
    console.error(err);
    if (!res.headersSent) send(res, 500, V.layout('Error', '<section class="card"><h1>Something went wrong</h1><p><a href="/">Back to Today</a></p></section>'));
  });
}).listen(PORT, () => console.log(`Nutris app on port ${PORT}`));
