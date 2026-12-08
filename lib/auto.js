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
  { key: 'letters_5d', label: 'Missing letters, 5 days before', detail: 'To the law firm, only while a letter is still missing.' },
  { key: 'letters_2d', label: 'Missing letters, 2 days before', detail: 'To the law firm, second and last automatic chase.' },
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
const sign = `\n\nThank you,\nNutris Legal Nurse Consultants\n${PHONE} · ${OFFICE}`;

function contacts(b, nurse) {
  return {
    firm: { email: b.requested_email, phone: b.requested_sms_at ? b.requested_phone : '' },
    nurse: { email: nurse && nurse.email, phone: nurse && nurse.sms_consent_at ? nurse.phone : '' },
    client: { email: b.client_email, phone: b.client_sms_ok ? b.client_phone : '' },
  };
}

// Builds the message for a rule. Returns { who, subject, email, text } or null when there is nothing to say.
function compose(rule, b, nurse, appUrl) {
  const missing = [MISSING.includes(b.demand_status) && 'demand letter', MISSING.includes(b.response_status) && 'response letter'].filter(Boolean);
  switch (rule) {
    case 'assigned_nurse':
      return { who: 'nurse', subject: `New Nutris exam: ${b.client_name}, ${prettyDate(b.dme_date)}`,
        email: `Hi ${first(nurse.name)},\n\nYou're assigned to a Nutris exam:\n\nClient: ${b.client_name}${b.client_phone ? ` (${b.client_phone})` : ''}\nWhen: ${when(b)}\nWhere: ${where(b)}${b.doctor ? `\nDoctor: ${b.doctor}` : ''}${b.language ? `\nLanguage: ${b.language}` : ''}\n\nPlease call the client before the exam. Everything, including directions and letters, is in the Nutris app:\n${appUrl}/nurse/b/${b.id}${sign}`,
        text: `Nutris: new exam ${b.client_name}, ${when(b)}, ${b.city || ''}. Details in the Nutris app: ${appUrl}/nurse/b/${b.id}` };
    case 'assigned_firm':
      return { who: 'firm', subject: `Nurse confirmed: ${b.client_name}, ${prettyDate(b.dme_date)}`,
        email: `Hello${b.requested_by ? ' ' + first(b.requested_by) : ''},\n\nYour Nutris nurse is confirmed for ${b.client_name}'s exam on ${when(b)}${where(b) ? ` at ${where(b)}` : ''}. Your nurse is ${first(nurse.name)}, and she will call your client before the exam.${missing.length ? `\n\nWe still need the ${missing.join(' and ')}. You can reply with it attached.` : ''}${sign}`,
        text: `Nutris: nurse ${first(nurse.name)} is confirmed for ${b.client_name}, ${when(b)}.${missing.length ? ` Still needed: ${missing.join(', ')}.` : ''}` };
    case 'assigned_client':
      return { who: 'client', subject: `Your medical exam on ${prettyDate(b.dme_date)}`,
        email: `Hello ${first(b.client_name)},\n\nThis is Nutris Legal Nurse Consultants. A Nutris nurse, ${first(nurse.name)}, will be with you at your medical exam on ${when(b)}${where(b) ? ` at ${where(b)}` : ''}. She will call you before the exam to go over what to expect.${sign}`,
        text: `Nutris: your nurse ${first(nurse.name)} will be with you at your exam ${when(b)}${where(b) ? ' at ' + where(b) : ''}. She'll call you before. Questions: 1-833-933-6363. Reply STOP to opt out.` };
    case 'prep_2d': case 'prep_1d':
      if (b.client_called) return null;
      return { who: 'nurse', subject: `Prep call due: ${b.client_name}, ${prettyDate(b.dme_date)}`,
        email: `Hi ${first(nurse.name)},\n\nReminder: please call ${b.client_name}${b.client_phone ? ` at ${b.client_phone}` : ''} before the exam on ${when(b)}, then tap "Mark prep call done" in the Nutris app:\n${appUrl}/nurse/b/${b.id}${sign}`,
        text: `Nutris: prep call due for ${b.client_name}${b.client_phone ? ' ' + b.client_phone : ''} (exam ${when(b)}). Mark it done in the app.` };
    case 'client_1d':
      return { who: 'client', subject: `Reminder: your medical exam tomorrow`,
        email: `Hello ${first(b.client_name)},\n\nA reminder that your medical exam is tomorrow, ${when(b)}${where(b) ? `, at ${where(b)}` : ''}.${nurse ? ` Your Nutris nurse ${first(nurse.name)} will meet you there.` : ''} Please call us if anything changes.${sign}`,
        text: `Nutris reminder: your exam is tomorrow ${when(b)}${where(b) ? ' at ' + where(b) : ''}.${nurse ? ' Your nurse ' + first(nurse.name) + ' will meet you.' : ''} Reply STOP to opt out.` };
    case 'letters_5d': case 'letters_2d':
      if (!missing.length) return null;
      return { who: 'firm', subject: `Still needed for ${b.client_name}'s DME on ${prettyDate(b.dme_date)}`,
        email: `Hello${b.requested_by ? ' ' + first(b.requested_by) : ''},\n\nFor ${b.client_name}'s exam on ${when(b)}, we still need the ${missing.join(' and ')}. Please reply to this email with ${missing.length > 1 ? 'them' : 'it'} attached.${sign}`,
        text: `Nutris: for ${b.client_name}'s DME ${prettyDate(b.dme_date)} we still need the ${missing.join(' and ')}. Please email ${OFFICE}.` };
    case 'after_exam': {
      if (b.report_received) return null;
      const kinds = db.prepare("SELECT kind FROM documents WHERE booking_id = ? AND kind IN ('summary', 'audio')").all(b.id).map((d) => d.kind);
      const need = ['summary', 'audio'].filter((k) => !kinds.includes(k));
      if (!need.length) return null;
      return { who: 'nurse', subject: `Please upload: ${b.client_name} (${prettyDate(b.dme_date)})`,
        email: `Hi ${first(nurse.name)},\n\nThank you for covering ${b.client_name}'s exam. Please upload the ${need.join(' and ')} in the Nutris app:\n${appUrl}/nurse/b/${b.id}${sign}`,
        text: `Nutris: please upload the ${need.join(' and ')} for ${b.client_name} (${prettyDate(b.dme_date)}) in the app.` };
    }
    default: return null;
  }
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
function everyoneEmails(b, nurse) {
  const missing = [MISSING.includes(b.demand_status) && 'demand letter', MISSING.includes(b.response_status) && 'response letter'].filter(Boolean);
  const details = `Client: ${b.client_name}\nWhen: ${when(b)}\nWhere: ${where(b) || 'to be confirmed'}${b.doctor ? `\nDoctor: ${b.doctor}` : ''}${b.language ? `\nLanguage: ${b.language}` : ''}`;
  const out = [];
  if (b.requested_email) out.push({ who: 'firm', to: b.requested_email, subject: `Exam details: ${b.client_name}, ${prettyDate(b.dme_date)}`,
    text: `Hello${b.requested_by ? ' ' + first(b.requested_by) : ''},\n\nHere are the details for your client's exam:\n\n${details}\nNutris nurse: ${nurse ? first(nurse.name) : 'being assigned'}\n${missing.length ? `\nStill needed from you: ${missing.join(' and ')}. Please reply with ${missing.length > 1 ? 'them' : 'it'} attached.\n` : ''}${sign}` });
  if (nurse && nurse.email) out.push({ who: 'nurse', to: nurse.email, subject: `Exam details: ${b.client_name}, ${prettyDate(b.dme_date)}`,
    text: `Hi ${first(nurse.name)},\n\nHere are the details for your Nutris exam:\n\n${details}\nClient phone: ${b.client_phone || 'not on file'}${b.client_email ? `\nClient email: ${b.client_email}` : ''}\nLaw firm: ${b.law_firm || ''}\n\n${b.client_called ? '' : 'Please call the client before the exam and mark the prep call done in the app.\n'}Everything is in the Nutris app.${sign}` });
  if (b.client_email) out.push({ who: 'client', to: b.client_email, subject: `Your medical exam on ${prettyDate(b.dme_date)}`,
    text: `Hello ${first(b.client_name)},\n\nThis is Nutris Legal Nurse Consultants, working with ${b.law_firm || 'your law firm'}. A Nutris nurse${nurse ? `, ${first(nurse.name)},` : ''} will be with you at your medical exam:\n\nWhen: ${when(b)}\nWhere: ${where(b) || 'to be confirmed'}${b.doctor ? `\nDoctor: ${b.doctor}` : ''}\n\nYour nurse will call you before the exam to go over what to expect. Please reply or call us if anything changes.${sign}` });
  return out;
}

module.exports = { RULES, getSettings, setSetting, onAssign, runTimed, start, everyoneEmails };
