// Automatic messages: emails/texts the app sends on its own at the right moments.
// Safety: everything starts OFF. Test mode sends every message to the office inbox instead of the real person.
// Each rule sends at most once per booking (auto_log), only between 8 AM and 7 PM business time.
const db = require('./db');
const mailer = require('./mailer');
const { today, addDays, prettyDate, prettyTime, TZ } = require('./util');

db.exec(`
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS auto_log (
  booking_id INTEGER NOT NULL, rule TEXT NOT NULL, sent_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (booking_id, rule)
);`);

const OFFICE = process.env.OFFICE_EMAIL || 'WeDoDMEs@nutrisconsulting.com';
const PHONE = '1-833-WE-DO-DME’s';
const MISSING = ["Don't have it", "Don't have it yet"];

const RULES = [
  { key: 'assigned_nurse', label: 'Nurse assigned → tell the nurse', detail: 'Exam details as soon as a nurse is assigned.' },
  { key: 'assigned_firm', label: 'Nurse assigned → tell the law firm', detail: '"Your nurse is confirmed" (first name only).' },
  { key: 'assigned_client', label: 'Nurse assigned → tell the client', detail: 'Short intro: a Nutris nurse will be at the exam and will call first.' },
  { key: 'prep_2d', label: 'Prep call reminder, 2 days before', detail: 'To the nurse, only if the prep call is not marked done.' },
  { key: 'prep_1d', label: 'Prep call reminder, 1 day before', detail: 'To the nurse, only if the prep call is still not done.' },
  { key: 'client_1d', label: 'Exam reminder to client, 1 day before', detail: 'Date, time, place and nurse first name.' },
  { key: 'letters_5d', label: 'Missing info, 5 days before', detail: 'To the law firm, only while something is still missing: letters, client phone, address, time or doctor.' },
  { key: 'letters_2d', label: 'Missing info, 2 days before', detail: 'To the law firm, second and last automatic chase.' },
  { key: 'after_exam', label: 'Summary and audio, day after the exam', detail: 'To the nurse, only if they are not uploaded yet.' },
];

function getSettings() {
  const rows = Object.fromEntries(db.prepare('SELECT key, value FROM settings').all().map((r) => [r.key, r.value]));
  const s = { on: rows.auto_on === '1', test: rows.auto_test !== '0', since: rows.auto_since || '', rules: {} };
  RULES.forEach((r) => { s.rules[r.key] = rows['rule_' + r.key] !== '0'; });
  return s;
}
function setSetting(key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
}

const first = (name) => String(name || '').trim().split(/\s+/)[0] || '';
const when = (b) => `${prettyDate(b.dme_date)}${b.dme_time ? ' at ' + prettyTime(b.dme_time) : ''}`;
const where = (b) => [b.address, b.city, [b.state, b.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
// Law firms and clients get "Thank you for choosing Nutris"; nurses work with us, so theirs is a plain thank you.
const sign = `\n\nThank you for choosing Nutris\n${PHONE} · ${OFFICE}`;
const signNurse = `\n\nThank you,\nNutris\n${PHONE} · ${OFFICE}`;
// Private link that opens this exam's "add documents" page, no sign-in needed.
const addLink = (b, appUrl) => (b.upload_token && appUrl ? `${appUrl}/u/${b.upload_token}` : '');

function contacts(b, nurse) {
  return {
    firm: { email: b.requested_email, phone: b.requested_sms_at ? b.requested_phone : '' },
    nurse: { email: nurse && nurse.email, phone: nurse && nurse.sms_consent_at ? nurse.phone : '' },
    client: { email: b.client_email, phone: b.client_sms_ok ? b.client_phone : '' },
  };
}

// What the law firm still owes us for this booking, in plain words.
function firmNeeds(b) {
  return [MISSING.includes(b.demand_status) && 'Demand letter / exam notice', MISSING.includes(b.response_status) && 'Response / objection letter',
    !b.client_phone && "Client's phone number", !(b.address && b.city) && 'Exam address', !b.dme_time && 'Exam time', !b.doctor && "Doctor's name"].filter(Boolean);
}
const bullets = (list) => list.map((x) => `• ${x}`).join('\n');
// The exam facts, one per line. Each audience gets only the lines it should see.
function facts(b, nurse, who) {
  const L = [];
  if (who !== 'client') L.push(`Client: ${b.client_name}`);
  if (who === 'nurse') { L.push(`Client phone: ${b.client_phone || 'not on file yet'}`); if (b.client_email) L.push(`Client email: ${b.client_email}`); }
  L.push(`When: ${when(b)}${b.dme_time ? '' : ' (time to be confirmed)'}`);
  L.push(`Where: ${where(b) || 'to be confirmed'}`);
  if (b.doctor) L.push(`Doctor: ${b.doctor}`);
  if (b.exam_type && who !== 'client') L.push(`Exam type: ${b.exam_type}`);
  if (b.language && who !== 'client') L.push(`Language: ${b.language}`);
  if (who === 'nurse' && b.law_firm) L.push(`Law firm: ${b.law_firm}`);
  if (who !== 'nurse') L.push(`Your nurse: ${nurse ? first(nurse.name) : 'being assigned'}`);
  return L.join('\n');
}
const hiFirm = (b) => `Hello${b.requested_by ? ' ' + first(b.requested_by) : ''},`;
const lettersOwed = (b) => MISSING.includes(b.demand_status) || MISSING.includes(b.response_status);
const stillNeeded = (need, b, appUrl) => (need.length ? `\n\nStill needed from you:\n${bullets(need)}${lettersOwed(b) && addLink(b, appUrl) ? `\n\nAdd the letters straight to this exam, no sign-in needed:\n${addLink(b, appUrl)}\n\nOr reply to this email with the details or the letters attached.` : '\n\nJust reply to this email with the details or the letters attached.'}` : '');

// Builds the message for a rule. Returns { who, subject, email, text } or null when there is nothing to say.
// Three audiences, three voices: the nurse gets working details, the law firm gets status, the client gets reassurance.
function compose(rule, b, nurse, appUrl) {
  const need = firmNeeds(b);
  const app = `${appUrl}/nurse/b/${b.id}`;
  switch (rule) {
    case 'assigned_nurse':
      return { who: 'nurse', subject: `New assignment: ${b.client_name}, ${prettyDate(b.dme_date)}`,
        email: `Hi ${first(nurse.name)},\n\nYou have a new Nutris exam. Here is everything you need:\n\n${facts(b, nurse, 'nurse')}${b.nurse_notes ? `\n\nInstructions from the office:\n${b.nurse_notes}` : ''}\n\nBefore the exam:\n• Call the client to introduce yourself and go over what to expect.\n• Tap "I called the client" in the app so the office knows it's done.\n\nAfter the exam:\n• Upload your summary and the audio recording in the app.\n\nDirections, letters and notes are all in one place:\n${app}\n\nCan't cover this one? Call the office right away at ${PHONE}.${signNurse}`,
        text: `Nutris: new exam ${b.client_name}, ${when(b)}, ${b.city || ''}. Details in the Nutris app: ${app}` };
    case 'assigned_firm':
      return { who: 'firm', subject: `Nurse confirmed: ${b.client_name}, ${prettyDate(b.dme_date)}`,
        email: `${hiFirm(b)}\n\nYour Nutris nurse is confirmed for your client's exam.\n\n${facts(b, nurse, 'firm')}\n\nWhat happens next:\n• ${first(nurse.name)} will call your client before the exam.\n• Your nurse attends the exam and documents it.\n• Afterwards we send you the nurse's summary.${stillNeeded(need, b, appUrl)}\n\nIf the date, time or location changes, reply to this email or call ${PHONE} and we'll update everyone.${sign}`,
        text: `Nutris: nurse ${first(nurse.name)} is confirmed for ${b.client_name}, ${when(b)}.${need.length ? ` Still needed: ${need.join(', ')}.` : ''}` };
    case 'assigned_client':
      return { who: 'client', subject: `Your nurse for your medical exam on ${prettyDate(b.dme_date)}`,
        email: `Hello ${first(b.client_name)},\n\nThis is Nutris Legal Nurse Consultants. ${b.law_firm ? `Your attorney's office, ${b.law_firm},` : "Your attorney's office"} asked us to have a nurse with you at your upcoming medical exam.\n\n${facts(b, nurse, 'client')}\n\nWhat to expect:\n• ${first(nurse.name)} will call you before the exam to say hello and answer your questions.\n• Your nurse will meet you at the exam and stay with you while you are there.\n• There is nothing you need to prepare for us.\n\nIf anything changes or you have a question, call us at ${PHONE} or reply to this email.${sign}`,
        text: `Nutris: your nurse ${first(nurse.name)} will be with you at your exam ${when(b)}${where(b) ? ' at ' + where(b) : ''}. You'll get a call before. Questions: 1-833-933-6363. Reply STOP to opt out.` };
    case 'prep_2d': case 'prep_1d':
      if (b.client_called) return null;
      return { who: 'nurse', subject: `Prep call due: ${b.client_name}, exam ${rule === 'prep_1d' ? 'tomorrow' : prettyDate(b.dme_date)}`,
        email: `Hi ${first(nurse.name)},\n\nA quick reminder: the prep call for this exam isn't marked done yet.\n\nClient: ${b.client_name}\nClient phone: ${b.client_phone || 'not on file, call the office'}\nWhen: ${when(b)}\nWhere: ${where(b) || 'to be confirmed'}\n\nPlease call the client${rule === 'prep_1d' ? ' today' : ''}, then tap "I called the client" in the app:\n${app}\n\nAlready called? Marking it done stops these reminders.${signNurse}`,
        text: `Nutris: prep call due for ${b.client_name}${b.client_phone ? ' ' + b.client_phone : ''} (exam ${when(b)}). Mark it done in the app.` };
    case 'client_1d':
      return { who: 'client', subject: 'Reminder: your medical exam is tomorrow',
        email: `Hello ${first(b.client_name)},\n\nA friendly reminder that your medical exam is tomorrow.\n\n${facts(b, nurse, 'client')}\n\n${nurse ? `${first(nurse.name)} will meet you there. ` : ''}If you are running late or something has changed, please call us at ${PHONE} so we can let everyone know.${sign}`,
        text: `Nutris reminder: your exam is tomorrow ${when(b)}${where(b) ? ' at ' + where(b) : ''}.${nurse ? ' Your nurse ' + first(nurse.name) + ' will meet you.' : ''} Reply STOP to opt out.` };
    case 'letters_5d': case 'letters_2d':
      if (!need.length) return null;
      return { who: 'firm', subject: `Still needed for ${b.client_name}'s exam on ${prettyDate(b.dme_date)}`,
        email: `${hiFirm(b)}\n\n${b.client_name}'s exam is ${rule === 'letters_2d' ? 'in 2 days' : 'coming up'}, and we are still missing a few things to have your nurse fully prepared.\n\nClient: ${b.client_name}\nWhen: ${when(b)}\n\nStill needed from you:\n${bullets(need)}${lettersOwed(b) && addLink(b, appUrl) ? `\n\nAdd the letters straight to this exam, no sign-in needed:\n${addLink(b, appUrl)}\n\nOr reply to this email with them attached.` : '\n\nJust reply to this email with the details.'} If a letter won't be available, let us know and we'll stop asking.${sign}`,
        text: `Nutris: for ${b.client_name}'s exam ${prettyDate(b.dme_date)} we still need: ${need.join(', ')}. Please email ${OFFICE}.` };
    case 'after_exam': {
      if (b.report_received) return null;
      const kinds = db.prepare("SELECT kind FROM documents WHERE booking_id = ? AND kind IN ('summary', 'audio')").all(b.id).map((d) => d.kind);
      const missing = ['summary', 'audio'].filter((k) => !kinds.includes(k));
      if (!missing.length) return null;
      return { who: 'nurse', subject: `Please upload: ${b.client_name}, exam ${prettyDate(b.dme_date)}`,
        email: `Hi ${first(nurse.name)},\n\nThank you for covering ${b.client_name}'s exam. To close it out we still need:\n\n${bullets(missing.map((k) => (k === 'summary' ? 'Your written summary' : 'The audio recording')))}\n\nYou can upload both from your phone or computer here:\n${app}\n\nThe law firm is waiting on your summary, so today is ideal.${signNurse}`,
        text: `Nutris: please upload the ${missing.join(' and ')} for ${b.client_name} (${prettyDate(b.dme_date)}) in the app.` };
    }
    default: return null;
  }
}

// A sample of each message with made-up people, for the Preview links on the Messages page.
function preview(rule, appUrl) {
  const b = { id: 0, client_name: 'Maria Sample', client_phone: '(602) 555-0142', client_email: 'maria@example.com', dme_date: addDays(today(), rule.endsWith('_1d') ? 1 : rule === 'after_exam' ? -1 : rule.endsWith('_2d') ? 2 : 6), dme_time: '10:30',
    address: '2400 E Camelback Rd, Suite 300', city: 'Phoenix', state: 'AZ', zip: '85016', doctor: 'Dr. Alan Example', language: 'Spanish', law_firm: 'Sample & Partners', requested_by: 'Pat Example',
    requested_email: 'pat@example.com', demand_status: "Don't have it yet", response_status: 'Received', upload_token: '0123456789abcdef0123456789abcdef', nurse_notes: '', client_called: 0, report_received: 0 };
  const msg = compose(rule, b, { name: 'Jordan Example', email: 'jordan@example.com' }, appUrl);
  return msg ? { ...msg, html: mailer.brandHtml(msg.email, msg.subject) } : null;
}

// Send one rule for one booking, once. Returns true if something was queued.
function fire(rule, b, appUrl, s = getSettings()) {
  if (!s.on || !s.rules[rule] || b.cancelled) return false;
  // Only bookings added after automatic messages were switched on (keeps imported/old bookings quiet).
  if (s.since && (b.created_at || '') < s.since) return false;
  if (db.prepare('SELECT 1 FROM auto_log WHERE booking_id = ? AND rule = ?').get(b.id, rule)) return false;
  const nurse = b.nurse_id ? db.prepare('SELECT * FROM nurses WHERE id = ?').get(b.nurse_id) : null;
  if (['assigned_nurse', 'assigned_firm', 'assigned_client', 'prep_2d', 'prep_1d', 'after_exam'].includes(rule) && !nurse) return false;
  const msg = compose(rule, b, nurse, appUrl);
  if (!msg) return false;
  const c = contacts(b, nurse)[msg.who];
  let sent = false;
  if (s.test) {
    // Test mode: one email to the office showing exactly what would have gone out, and to whom.
    mailer.queueEmail({ to: OFFICE, kind: 'auto', bookingId: b.id, recipient: msg.who,
      subject: `[TEST] ${msg.subject}`,
      text: `TEST MODE: this would have gone to the ${msg.who}${c.email ? ` by email (${c.email})` : ''}${c.phone ? `${c.email ? ' and' : ''} by text (${c.phone})` : ''}${!c.email && !c.phone ? ' but there is no email or agreed phone on file' : ''}.\n\n--- Email ---\n${msg.email}\n\n--- Text ---\n${msg.text}` });
    sent = true;
  } else {
    if (c.email) { mailer.queueEmail({ to: c.email, subject: msg.subject, text: msg.email, kind: 'auto', bookingId: b.id, recipient: msg.who }); sent = true; }
    if (c.phone) { mailer.queueText({ to: c.phone, text: msg.text, kind: 'auto', bookingId: b.id, recipient: msg.who }); sent = true; }
  }
  if (sent) db.prepare('INSERT OR IGNORE INTO auto_log (booking_id, rule) VALUES (?, ?)').run(b.id, rule);
  return sent;
}

const BOOKING = 'SELECT b.* FROM bookings b WHERE b.cancelled = 0';
function onAssign(bookingId, appUrl) {
  const b = db.prepare(`${BOOKING} AND b.id = ?`).get(bookingId);
  if (!b || b.dme_date < today()) return 0;
  // A new nurse on the booking: let the assignment messages go out again for her.
  db.prepare("DELETE FROM auto_log WHERE booking_id = ? AND rule IN ('assigned_nurse', 'assigned_firm', 'assigned_client')").run(bookingId);
  return ['assigned_nurse', 'assigned_firm', 'assigned_client'].filter((r) => fire(r, b, appUrl)).length;
}

function businessHour() {
  const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
  return h >= 8 && h < 19;
}

// The timed rules. force = run even outside business hours (the "Run now" button).
function runTimed(appUrl, force = false) {
  const s = getSettings();
  if (!s.on || (!force && !businessHour())) return 0;
  const t = today();
  const on = (d) => db.prepare(`${BOOKING} AND b.dme_date = ?`).all(d);
  let n = 0;
  on(addDays(t, 2)).forEach((b) => { n += fire('prep_2d', b, appUrl, s); n += fire('letters_2d', b, appUrl, s); });
  on(addDays(t, 1)).forEach((b) => { n += fire('prep_1d', b, appUrl, s); n += fire('client_1d', b, appUrl, s); });
  on(addDays(t, 5)).forEach((b) => { n += fire('letters_5d', b, appUrl, s); });
  on(addDays(t, -1)).forEach((b) => { n += fire('after_exam', b, appUrl, s); });
  return n;
}

function start(appUrl) {
  const tick = () => { try { runTimed(appUrl); } catch (e) { console.error('auto messages:', e.message); } };
  setTimeout(tick, 30 * 1000);
  setInterval(tick, 10 * 60 * 1000);
}

// "Email everyone": one click sends the client, the nurse and the law firm each their own email about the exam.
function everyoneEmails(b, nurse, appUrl = '') {
  const need = firmNeeds(b);
  const out = [];
  if (b.requested_email) out.push({ who: 'firm', to: b.requested_email, subject: `Exam details: ${b.client_name}, ${prettyDate(b.dme_date)}`,
    text: `${hiFirm(b)}\n\nHere is where things stand for your client's exam.\n\n${facts(b, nurse, 'firm')}${stillNeeded(need, b, appUrl)}\n\nIf the date, time or location changes, reply to this email or call ${PHONE} and we'll update everyone.${sign}` });
  if (nurse && nurse.email) out.push({ who: 'nurse', to: nurse.email, subject: `Exam details: ${b.client_name}, ${prettyDate(b.dme_date)}`,
    text: `Hi ${first(nurse.name)},\n\nHere are the current details for your Nutris exam.\n\n${facts(b, nurse, 'nurse')}${b.nurse_notes ? `\n\nInstructions from the office:\n${b.nurse_notes}` : ''}\n\n${b.client_called ? 'Your prep call is marked done. Thank you.' : 'Please call the client before the exam and tap "I called the client" in the app.'}\n\nEverything else is in the Nutris app.${signNurse}` });
  if (b.client_email) out.push({ who: 'client', to: b.client_email, subject: `Your medical exam on ${prettyDate(b.dme_date)}`,
    text: `Hello ${first(b.client_name)},\n\nThis is Nutris Legal Nurse Consultants, working with ${b.law_firm || "your attorney's office"}. A Nutris nurse will be with you at your medical exam.\n\n${facts(b, nurse, 'client')}\n\nYour nurse will call you before the exam to go over what to expect. If anything changes or you have a question, call us at ${PHONE} or reply to this email.${sign}` });
  return out;
}

module.exports = { RULES, getSettings, setSetting, onAssign, runTimed, start, everyoneEmails, preview };
