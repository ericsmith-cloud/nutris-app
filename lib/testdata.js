// Test copy only (TEST_SITE=1): fills the app with made-up law firms, nurses, bookings and documents, and runs an
// automatic rehearsal that plays the office, a law firm and a nurse against the real pages. Never loaded on the live site.
const crypto = require('node:crypto');
const db = require('./db');
const { today, addDays } = require('./util');

const ON = process.env.TEST_SITE === '1';
let H = null; // helpers handed over by server.js: insertBooking, saveDoc, hashPassword, makeSession, logEvent, PORT
const register = (helpers) => { H = helpers; };

// ---------- tiny PDF writer (plain text pages) so fake letters are real, openable PDFs ----------
function makePdf(title, lines) {
  const escp = (s) => String(s).replace(/[^\x20-\x7e]/g, '?').replace(/([\\()])/g, '\\$1');
  const body = ['BT', '/F2 16 Tf', '72 730 Td', `(${escp(title)}) Tj`, '/F1 11 Tf', '0 -14 Td', '(SAMPLE DOCUMENT FOR TESTING - NOT A REAL LEGAL DOCUMENT) Tj', '0 -26 Td',
    ...lines.flatMap((l) => [`(${escp(l)}) Tj`, '0 -16 Td']), 'ET'].join('\n');
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R /F2 6 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(body)} >>\nstream\n${body}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>'];
  let out = '%PDF-1.4\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(Buffer.byteLength(out)); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

// ---------- made-up people and places ----------
const FIRST = ['Maria', 'James', 'Linda', 'Robert', 'Patricia', 'Michael', 'Elena', 'David', 'Sofia', 'Daniel', 'Grace', 'Anthony', 'Nora', 'Victor', 'Hannah', 'Luis', 'Priya', 'Marcus', 'Olivia', 'Samuel', 'Carmen', 'Ethan', 'Renee', 'Omar', 'Julia', 'Kevin', 'Tanya', 'Andre', 'Bianca', 'Wesley'];
const LAST = ['Alvarez', 'Bennett', 'Castillo', 'Dawson', 'Ellis', 'Fuentes', 'Grant', 'Hughes', 'Ibarra', 'Jensen', 'Keller', 'Lopez', 'Monroe', 'Nguyen', 'Ortega', 'Park', 'Quinn', 'Reyes', 'Sutton', 'Tran', 'Underwood', 'Vargas', 'Whitaker', 'Young', 'Zamora', 'Delgado', 'Fischer', 'Okafor', 'Petrov', 'Rahman'];
const FIRMS = ['Harbor & Stone', 'Redwood Injury Law', 'Mesa Verde Legal', 'Blue Canyon Attorneys', 'Pacific Crest Law Group', 'Golden Gate Advocates', 'Sierra Trial Lawyers', 'Desert Sun Legal', 'Cedar & Finch', 'Lighthouse Law', 'North Star Injury', 'Saguaro Law Partners', 'Oak Ridge Counsel', 'Bayview Trial Group', 'Summit Legal', 'Rio Vista Law', 'Evergreen Advocates', 'Copper State Lawyers', 'Canyon Bridge Law', 'Maple & Reed'];
const PLACES = { CA: ['Los Angeles', 'Encino', 'Pasadena', 'Santa Monica', 'Long Beach', 'San Diego', 'Irvine', 'Oakland', 'Sacramento', 'Fresno', 'Santa Clarita', 'Riverside'], AZ: ['Phoenix', 'Scottsdale', 'Mesa', 'Tucson', 'Tempe'], NV: ['Las Vegas', 'Henderson', 'Reno'], TX: ['Houston', 'Dallas', 'Austin'], WA: ['Seattle', 'Tacoma'], OR: ['Portland', 'Salem'], CO: ['Denver', 'Boulder'], FL: ['Miami', 'Tampa'] };
const STATE_WEIGHT = ['CA', 'CA', 'CA', 'CA', 'CA', 'CA', 'CA', 'AZ', 'AZ', 'NV', 'TX', 'WA', 'OR', 'CO', 'FL'];
const STREETS = ['Wilshire Blvd', 'Main St', 'Camelback Rd', 'Sunset Blvd', 'Market St', 'Oak Ave', 'Medical Center Dr', 'Park Plaza', 'Harbor Way', 'Mission Rd'];
const EXAMS = ['Orthopedic', 'Neurological', 'Psychiatric', 'Pain management', 'Neuropsychological', 'Internal medicine'];
const LANGS = ['Spanish', 'Spanish', 'Spanish', 'Armenian', 'Korean', 'Vietnamese', 'Farsi'];

function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// One shared password for every made-up nurse and law firm login on the test copy, shown on the Test page.
function testPassword() {
  let row = db.prepare("SELECT value FROM settings WHERE key = 'test_password'").get();
  if (!row) { const pw = 'test-' + crypto.randomBytes(4).toString('hex'); db.prepare("INSERT INTO settings (key, value) VALUES ('test_password', ?)").run(pw); row = { value: pw }; }
  return row.value;
}

function counts() {
  const c = (t, w = '') => db.prepare(`SELECT COUNT(*) c FROM ${t} ${w}`).get().c;
  return { firms: c('firms', 'WHERE is_general = 0'), firmUsers: c('firm_users'), nurses: c('nurses'), bookings: c('bookings'), documents: c('documents'), messages: c('outbox') };
}

function wipe() {
  const fs = require('node:fs'), path = require('node:path');
  for (const d of [...db.prepare('SELECT stored FROM documents').all(), ...db.prepare('SELECT stored FROM deleted_documents').all()]) { try { fs.unlinkSync(path.join(db.DOCS_DIR, path.basename(d.stored))); } catch (e) { /* gone */ } }
  db.exec('BEGIN');
  try {
    for (const t of ['documents', 'deleted_documents', 'exam_notes', 'booking_activity', 'invoice_items', 'auto_log', 'outbox', 'time_off', 'bookings', 'firm_users', 'nurse_signups', 'nurses']) db.exec(`DELETE FROM ${t}`);
    db.exec('DELETE FROM firms WHERE is_general = 0');
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// Builds the made-up world. Sizes come from the Test page form.
function generate({ firms = 20, nurses = 60, bookings = 300, seed = 7 } = {}) {
  const r = rng(seed + counts().bookings);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const person = () => `${pick(FIRST)} ${pick(LAST)}`;
  const phone = () => `(555) 01${String(Math.floor(r() * 90) + 10)}-${String(Math.floor(r() * 9000) + 1000)}`;
  const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
  const pwHash = H.hashPassword(testPassword());
  const t = today();
  const made = { firms: 0, firmUsers: 0, nurses: 0, bookings: 0, documents: 0 };

  db.exec('BEGIN');
  try {
    const firmRows = [];
    for (let i = 0; i < firms; i++) {
      const name = FIRMS[i % FIRMS.length] + (i >= FIRMS.length ? ` ${Math.floor(i / FIRMS.length) + 1}` : '');
      let f = db.prepare('SELECT * FROM firms WHERE name = ?').get(name);
      if (!f) {
        const contact = person(), email = `${slug(contact.split(' ')[0])}@${slug(name)}.example.test`;
        const id = db.prepare('INSERT INTO firms (name, contact_name, email, token) VALUES (?, ?, ?, ?)').run(name, contact, email, db.newToken()).lastInsertRowid;
        f = db.prepare('SELECT * FROM firms WHERE id = ?').get(id); made.firms++;
        if (i % 2 === 0) { db.prepare("INSERT INTO firm_users (firm_id, name, email, firm_name, password_hash, status, must_change) VALUES (?, ?, ?, ?, ?, 'active', 0)").run(id, contact, email, name, pwHash); made.firmUsers++; }
      }
      firmRows.push(f);
    }
    const nurseRows = [];
    for (let i = 0; i < nurses; i++) {
      const st = pick(STATE_WEIGHT), name = person() + (i >= 200 ? ` ${i}` : ''), email = `nurse${Date.now().toString(36)}${i}@example.test`;
      const id = db.prepare('INSERT INTO nurses (name, phone, email, state, city, priority, weekly_promise, active, notes, password_hash, sms_consent_at) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)')
        .run(name, phone(), email, st, pick(PLACES[st]), 1 + Math.floor(r() * 5), Math.floor(r() * 4), 'Made-up nurse for testing', pwHash, r() < 0.7 ? new Date().toISOString() : null).lastInsertRowid;
      nurseRows.push({ id, state: st, name }); made.nurses++;
    }
    const allNurses = db.prepare('SELECT id, state, name FROM nurses WHERE active = 1').all();
    const byState = {}; allNurses.forEach((n) => { (byState[n.state] = byState[n.state] || []).push(n); });
    for (let i = 0; i < bookings; i++) {
      const offset = Math.floor(r() * 91) - 30;              // 30 days back to 60 days ahead
      const date = addDays(t, offset), past = offset < 0;
      const st = pick(STATE_WEIGHT), firm = pick(firmRows), client = person();
      const hour = 8 + Math.floor(r() * 9), min = pick(['00', '15', '30', '45']);
      const thin = r() < 0.12;                                // some requests arrive with details missing
      const haveDemand = past ? r() < 0.9 : r() < 0.6, haveResponse = past ? r() < 0.8 : r() < 0.45;
      const cancelled = r() < 0.06;
      const pool = byState[st] || [];
      const nurse = pool.length && (past || r() < 0.82) && !cancelled ? pick(pool) : null;
      const reportIn = past && nurse && r() < 0.8, invoiced = reportIn && r() < 0.65, paid = invoiced && r() < 0.6;
      const b = { dme_date: date, dme_time: thin && r() < 0.5 ? null : `${String(hour).padStart(2, '0')}:${min}`, law_firm: firm.name, firm_id: firm.id,
        requested_by: firm.contact_name, requested_email: firm.email, requested_phone: phone(), attorney_name: person(), client_name: client,
        client_phone: thin && r() < 0.5 ? null : phone(), client_email: r() < 0.5 ? `${slug(client)}@example.test` : null, client_sms_ok: r() < 0.5 ? 1 : 0,
        address: `${100 + Math.floor(r() * 9800)} ${pick(STREETS)}${r() < 0.4 ? `, Suite ${100 + Math.floor(r() * 500)}` : ''}`, city: pick(PLACES[st]), state: st, zip: String(10000 + Math.floor(r() * 89999)),
        doctor: thin && r() < 0.6 ? null : `Dr. ${pick(LAST)}`, exam_type: pick(EXAMS), language: r() < 0.14 ? pick(LANGS) : null,
        demand_status: haveDemand ? 'Received' : "Don't have it yet", response_status: haveResponse ? 'Received' : "Don't have it yet",
        client_called: nurse && (past || offset <= 2) && r() < 0.8 ? 1 : 0, cancelled: cancelled ? 1 : 0, nurse_id: nurse ? nurse.id : null,
        report_received: reportIn ? 1 : 0, summary_sent: invoiced ? 1 : 0, invoice_approved: 0, folder_sent: 0, nurse_paid: 0, marked_complete: paid ? 1 : 0, fee: String(pick([650, 700, 750, 800, 950])),
        date_received: addDays(date, -(3 + Math.floor(r() * 25))), source: 'test', notes: 'Made-up booking for testing' };
      const id = H.insertBooking(b); made.bookings++;
      const doc = (kind, name, title, lines, by) => { if (H.saveDoc(id, kind, { filename: name, data: makePdf(title, lines) }, 5e6, by)) made.documents++; };
      const head = [`Client: ${client}`, `Exam date: ${date}   Time: ${b.dme_time || 'to be confirmed'}`, `Examining doctor: ${b.doctor || 'to be confirmed'}`, `Location: ${b.address}, ${b.city}, ${st} ${b.zip}`, `Law firm: ${firm.name}`, ''];
      if (haveDemand) doc('demand', `Demand for exam - ${client}.pdf`, 'DEMAND FOR PHYSICAL EXAMINATION', [...head, 'Defendant demands that plaintiff appear for a physical examination', 'at the date, time and place stated above. The examination will', 'consist of a history, a physical examination and standard testing.', '', 'This is a made-up letter created by the Nutris test copy.'], 'firm');
      if (haveResponse) doc('response', `Response to demand - ${client}.pdf`, 'RESPONSE TO DEMAND FOR EXAMINATION', [...head, 'Plaintiff will appear for the examination subject to these conditions:', '1. A nurse observer will attend and audio record the examination.', '2. No x-rays or invasive testing will be performed.', '3. The examination will not exceed two hours.', '', 'This is a made-up letter created by the Nutris test copy.'], 'firm');
      if (reportIn) {
        doc('summary', `Nurse summary - ${client}.pdf`, 'NURSE OBSERVER SUMMARY', [...head, `Nurse: ${nurse.name}`, 'Arrived 20 minutes early. Client checked in without difficulty.', 'History taken first, then examination. Total time 1 hour 5 minutes.', 'No testing outside the agreed scope was attempted.', '', 'This is a made-up summary created by the Nutris test copy.'], 'nurse');
        if (H.saveDoc(id, 'audio', { filename: `Exam audio - ${client}.mp3`, data: Buffer.concat([Buffer.from('ID3\x03\x00\x00\x00\x00\x00\x0a', 'latin1'), crypto.randomBytes(2000)]) }, 5e6, 'nurse')) made.documents++;
      }
      if (invoiced) {
        db.prepare('INSERT INTO invoice_items (booking_id, code, name, qty, price, sort) VALUES (?, ?, ?, 1, ?, 0)').run(id, 'DME', 'Nurse observer at defense medical exam', Number(b.fee));
        db.prepare(`UPDATE bookings SET invoice_number = ?, invoice_sent_at = datetime('now', ?)${paid ? ", paid_at = datetime('now')" : ''} WHERE id = ?`).run(`T-${id}`, `-${Math.max(1, -offset - 2)} days`, id);
      }
      H.logEvent(id, 'Made-up booking created by the test-data generator');
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return made;
}

// ---------- the rehearsal: play each role against the real pages and report what happened ----------
async function rehearse() {
  const base = `http://127.0.0.1:${H.PORT}`;
  const steps = [];
  const cookie = (role, id = 0, ver = 0) => `ns=${H.makeSession(role, id, ver)}`;
  const call = async (who, label, expect, pathname, { method = 'GET', ck = '', form, json, multipart } = {}) => {
    const t0 = Date.now(); let status = 0, note = '', text = '';
    try {
      const headers = { ...(ck ? { Cookie: ck } : {}) }; let body;
      if (form) { headers['Content-Type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(form).toString(); }
      if (json) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
      if (multipart) { body = new FormData(); for (const [k, v] of Object.entries(multipart)) { if (v && v.data) body.append(k, new Blob([v.data], { type: 'application/pdf' }), v.filename); else body.append(k, String(v)); } }
      const res = await fetch(base + pathname, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(20000) });
      status = res.status; text = await res.text();
    } catch (e) { note = e.message; }
    const ok = typeof expect === 'function' ? !!expect(status, text) : expect.includes(status);
    steps.push({ who, label, ok, status, ms: Date.now() - t0, note });
    return { status, text, ok };
  };
  const check = (who, label, ok, note = '') => steps.push({ who, label, ok: !!ok, status: '', ms: 0, note });
  const pdf = (name) => ({ filename: name, data: makePdf('REHEARSAL DOCUMENT', ['Uploaded by the automatic rehearsal.']) });
  const t = today(), date = addDays(t, 9);
  const tag = 'Rehearsal ' + crypto.randomBytes(3).toString('hex');

  // 1. A law firm sends a request from the public form, with a demand letter attached.
  const general = db.prepare('SELECT token FROM firms WHERE is_general = 1').get();
  await call('Public', 'Front page opens', [200], '/');
  await call('Public', 'Law firm submits a request with a demand letter', [200, 303], `/r/${general.token}`, { method: 'POST', multipart: { dme_date: date, dme_time: '10:30', client_name: tag, client_phone: '(555) 0100-1234', address: '1 Test Plaza', city: 'Phoenix', state: 'AZ', zip: '85004', doctor: 'Dr. Rehearsal', requested_by: 'Pat Rehearsal', requested_email: 'pat@rehearsal.example.test', law_firm: 'Rehearsal Law', demand_status: "Don't have it yet", response_status: "Don't have it yet", demand_file: pdf('Demand - rehearsal.pdf') } });
  const bk = db.prepare('SELECT * FROM bookings WHERE client_name = ? ORDER BY id DESC').get(tag);
  check('Public', 'The request became a booking in the office', bk, bk ? `booking #${bk.id}` : 'no booking was created');
  if (!bk) return steps;
  check('Public', 'The demand letter was saved and marked Received', db.prepare("SELECT 1 FROM documents WHERE booking_id = ? AND kind = 'demand'").get(bk.id) && db.prepare('SELECT demand_status s FROM bookings WHERE id = ?').get(bk.id).s === 'Received');
  check('Public', 'A confirmation email to the law firm was written', db.prepare("SELECT 1 FROM outbox WHERE booking_id = ? AND to_email = 'pat@rehearsal.example.test'").get(bk.id));

  // 2. The office works the booking.
  const S = cookie('s');
  for (const [label, p] of [['Today page', '/'], ['Dispatch board', '/dispatch'], ['Bookings list', '/bookings'], ['Nurses list', '/nurses'], ['Invoices', '/invoices'], ['Messages', '/emails'], ['Backups', '/backup'], ['The new booking', `/bookings/${bk.id}`]]) await call('Office', `${label} opens`, [200], p, { ck: S });
  let nurse = db.prepare("SELECT * FROM nurses WHERE state = 'AZ' AND active = 1 AND password_hash IS NOT NULL ORDER BY id LIMIT 1").get();
  if (!nurse) { const id = db.prepare("INSERT INTO nurses (name, phone, email, state, city, priority, active, password_hash) VALUES ('Rehearsal Nurse', '(555) 0100-9999', ?, 'AZ', 'Phoenix', 1, 1, ?)").run(`rn${Date.now()}@example.test`, H.hashPassword(testPassword())).lastInsertRowid; nurse = db.prepare('SELECT * FROM nurses WHERE id = ?').get(id); }
  await call('Office', `Assigns nurse ${nurse.name}`, [303], `/bookings/${bk.id}/assign`, { method: 'POST', ck: S, form: { nurse_id: nurse.id } });
  check('Office', 'The nurse is on the booking and Job Notes recorded it', db.prepare('SELECT nurse_id n FROM bookings WHERE id = ?').get(bk.id).n === nurse.id && db.prepare("SELECT 1 FROM booking_activity WHERE booking_id = ? AND body LIKE 'Nurse assigned%'").get(bk.id));
  await call('Office', 'Edits a cell on the Hourly sheet', (s, x) => s === 200 && /"ok":true/.test(x), `/bookings/${bk.id}/cell`, { method: 'POST', ck: S, json: { field: 'doctor', value: 'Dr. Changed' } });
  await call('Office', 'Adds a team note', [303], `/bookings/${bk.id}/activity`, { method: 'POST', ck: S, form: { body: 'Rehearsal note from the office' } });
  await call('Office', 'Uploads a file', [303], `/bookings/${bk.id}/docs`, { method: 'POST', ck: S, multipart: { kind: 'other', file: pdf('Office upload - rehearsal.pdf') } });
  await call('Office', 'Sends the law firm a reminder for the response letter', [303], `/bookings/${bk.id}/remind`, { method: 'POST', ck: S, form: { to: 'firm', channel: 'email', subject: 'Rehearsal reminder', body: 'Rehearsal: please send the response letter.' } });

  // 3. The law firm adds the missing letter from the email link, and uses its account.
  const tok = db.prepare('SELECT upload_token t FROM bookings WHERE id = ?').get(bk.id).t;
  await call('Law firm', 'Opens the "add documents" link from the email', [200], `/u/${tok}`);
  await call('Law firm', 'Drops in the response letter', (s, x) => s === 200 && /"ok":true/.test(x), `/u/${tok}`, { method: 'POST', multipart: { ajax: '1', kind: 'response', file: pdf('Response - rehearsal.pdf') } });
  check('Law firm', 'The response letter now shows Received', db.prepare('SELECT response_status s FROM bookings WHERE id = ?').get(bk.id).s === 'Received');
  await call('Law firm', 'A made-up or old link is refused', [404, 410], '/u/00000000000000000000000000000000');
  const fu = db.prepare("SELECT u.*, (SELECT id FROM bookings b WHERE b.firm_id = u.firm_id ORDER BY id DESC LIMIT 1) own, (SELECT id FROM bookings b WHERE b.firm_id IS NOT NULL AND b.firm_id != u.firm_id ORDER BY id DESC LIMIT 1) other FROM firm_users u WHERE u.status = 'active' AND u.must_change = 0 ORDER BY u.id LIMIT 1").get();
  if (fu) {
    const F = cookie('f', fu.id, fu.session_version);
    await call('Law firm', 'Signs in and sees its bookings', [200], '/firm', { ck: F });
    if (fu.own) await call('Law firm', 'Opens one of its own exams', [200], `/firm/b/${fu.own}`, { ck: F });
    if (fu.other) await call('Law firm', "PRIVACY: cannot open another firm's exam", (s) => s !== 200, `/firm/b/${fu.other}`, { ck: F });
    await call('Law firm', 'PRIVACY: cannot open the office pages', (s) => s !== 200, `/bookings/${bk.id}`, { ck: F });
    await call('Law firm', 'Opens the video library', [200], '/firm/videos', { ck: F });
  } else check('Law firm', 'Account checks skipped', true, 'no made-up law firm login exists yet; generate test data first');

  // 4. The nurse does her part.
  const N = cookie('n', nurse.id, nurse.session_version || 0);
  await call('Nurse', 'Signs in and sees her schedule', [200], '/nurse', { ck: N });
  const mine = await call('Nurse', 'Opens the assigned exam', [200], `/nurse/b/${bk.id}`, { ck: N });
  check('Nurse', 'PRIVACY: her exam page shows no fee or invoice', mine.ok && !/invoice|\$\d/i.test(mine.text.replace(/<script[\s\S]*?<\/script>/g, '')));
  const notHers = db.prepare('SELECT id FROM bookings WHERE (nurse_id IS NULL OR nurse_id != ?) AND id != ? ORDER BY id DESC LIMIT 1').get(nurse.id, bk.id);
  if (notHers) await call('Nurse', "PRIVACY: cannot open another nurse's exam", (s) => s !== 200, `/nurse/b/${notHers.id}`, { ck: N });
  await call('Nurse', 'PRIVACY: cannot open the office pages', (s) => s !== 200, `/bookings/${bk.id}`, { ck: N });
  await call('Nurse', 'PRIVACY: cannot open the invoice', (s) => s !== 200, `/bookings/${bk.id}/invoice`, { ck: N });
  await call('Nurse', 'Marks the prep call done', [303], `/nurse/b/${bk.id}/called`, { method: 'POST', ck: N });
  await call('Nurse', 'Uploads her summary', [303], `/nurse/b/${bk.id}/upload`, { method: 'POST', ck: N, multipart: { kind: 'summary', file: pdf('Summary - rehearsal.pdf') } });
  await call('Nurse', 'Uploads the audio', [303], `/nurse/b/${bk.id}/upload`, { method: 'POST', ck: N, multipart: { kind: 'audio', file: { filename: 'Audio - rehearsal.mp3', data: Buffer.concat([Buffer.from('ID3'), crypto.randomBytes(800)]) } } });
  check('Nurse', 'Office sees the prep call, summary and audio', db.prepare('SELECT client_called c FROM bookings WHERE id = ?').get(bk.id).c === 1 && db.prepare("SELECT COUNT(DISTINCT kind) c FROM documents WHERE booking_id = ? AND kind IN ('summary', 'audio')").get(bk.id).c === 2);

  // 5. The office invoices and closes it out.
  await call('Office', 'Saves the invoice', [303], `/bookings/${bk.id}/billing`, { method: 'POST', ck: S, form: { item_code_0: 'DME', item_name_0: 'Nurse observer at defense medical exam', item_qty_0: '1', item_price_0: '750' } });
  await call('Office', 'Opens the printable invoice', [200], `/bookings/${bk.id}/invoice`, { ck: S });
  await call('Office', 'Emails the invoice to the law firm', [303], `/bookings/${bk.id}/invoice-email`, { method: 'POST', ck: S });
  await call('Office', 'Marks it paid', [303], `/bookings/${bk.id}/paid`, { method: 'POST', ck: S });
  check('Office', 'The booking shows invoiced and paid', (() => { const x = db.prepare('SELECT invoice_sent_at s, paid_at p FROM bookings WHERE id = ?').get(bk.id); return x.s && x.p; })());
  await call('Office', 'Cancels the booking', [303], `/bookings/${bk.id}/cancel`, { method: 'POST', ck: S });
  await call('Office', 'Restores it', [303], `/bookings/${bk.id}/restore`, { method: 'POST', ck: S });
  check('Office', 'Job Notes holds the whole story', db.prepare("SELECT COUNT(*) c FROM booking_activity WHERE booking_id = ? AND kind = 'event'").get(bk.id).c >= 8, `${db.prepare("SELECT COUNT(*) c FROM booking_activity WHERE booking_id = ?").get(bk.id).c} entries`);
  await call('Signed out', 'PRIVACY: a signed-out visitor cannot open a booking', (s) => s !== 200, `/bookings/${bk.id}`);
  await call('Signed out', 'PRIVACY: a signed-out visitor cannot download a backup', (s) => s !== 200, '/backup/db');

  // 6. Speed with the current amount of data: the busiest pages, ten times each.
  for (const [label, p] of [['Today page', '/'], ['Bookings list', '/bookings?show=all'], ['Dispatch month', '/dispatch?v=month'], ['Month sheet', '/?v=month']]) {
    const times = []; for (let i = 0; i < 10; i++) { const t0 = Date.now(); const res = await fetch(base + p, { headers: { Cookie: S } }); await res.text(); times.push(Date.now() - t0); }
    const avg = Math.round(times.reduce((a, b) => a + b, 0) / times.length), worst = Math.max(...times);
    steps.push({ who: 'Speed', label: `${label}: average ${avg} ms, slowest ${worst} ms`, ok: avg < 1500, status: '', ms: avg, note: avg < 400 ? 'fast' : avg < 1500 ? 'acceptable' : 'too slow' });
  }
  return steps;
}

module.exports = { ON, register, makePdf, testPassword, counts, wipe, generate, rehearse };
