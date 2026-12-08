// Sends email from the office inbox over SMTP (TLS, port 465). No packages.
// Turn on by setting SMTP_PASS on Render (a Google App Password for the office account).
// Until then every email is saved in the outbox as "Held" and nothing leaves the app.
const tls = require('node:tls');
const crypto = require('node:crypto');
const db = require('./db');

const FROM_EMAIL = process.env.OFFICE_EMAIL || 'WeDoDMEs@nutrisconsulting.com';
const FROM_NAME = 'Nutris Legal Nurse Consultants';
const HOST = process.env.SMTP_HOST || 'smtp.gmail.com';
const PORT = Number(process.env.SMTP_PORT || 465);
const USER = process.env.SMTP_USER || FROM_EMAIL;
const PASS = process.env.SMTP_PASS || '';
const enabled = () => !!PASS && process.env.EMAIL_OFF !== '1';

function smtpSend({ to, subject, text }) {
  return new Promise((resolve, reject) => {
    const sock = tls.connect({ host: HOST, port: PORT, servername: HOST });
    sock.setEncoding('utf8');
    sock.setTimeout(20000, () => { sock.destroy(); reject(new Error('Email server timed out')); });
    let buf = '';
    const waiters = [];
    sock.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.search(/^\d{3} .*\r?\n/m)) !== -1) { // a final reply line ("250 ok"), not "250-..."
        const end = buf.indexOf('\n', i) + 1;
        const reply = buf.slice(0, end); buf = buf.slice(end);
        const w = waiters.shift(); if (w) w(reply);
      }
    });
    sock.on('error', reject);
    const next = () => new Promise((r) => waiters.push(r));
    const cmd = async (line, ok) => {
      if (line !== null) sock.write(line + '\r\n');
      const reply = await next();
      const code = Number(reply.slice(0, 3)) || Number((reply.match(/^(\d{3}) /m) || [])[1]);
      if (!ok.includes(code)) throw new Error(`Email server said: ${reply.trim().split('\n').pop()}`);
      return reply;
    };
    const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
    const header = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
    const msg = [
      `From: ${header(FROM_NAME)} <${FROM_EMAIL}>`,
      `To: <${to}>`,
      `Reply-To: <${FROM_EMAIL}>`,
      `Subject: ${header(subject)}`,
      `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
      `Message-ID: <${crypto.randomUUID()}@${FROM_EMAIL.split('@')[1]}>`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      b64(text).replace(/.{76}/g, '$&\r\n'),
    ].join('\r\n');
    (async () => {
      await cmd(null, [220]);
      await cmd('EHLO nutris-app', [250]);
      await cmd('AUTH LOGIN', [334]);
      await cmd(b64(USER), [334]);
      await cmd(b64(PASS), [235]);
      await cmd(`MAIL FROM:<${FROM_EMAIL}>`, [250]);
      await cmd(`RCPT TO:<${to}>`, [250, 251]);
      await cmd('DATA', [354]);
      await cmd(msg + '\r\n.', [250]);
      sock.write('QUIT\r\n'); sock.end();
      resolve();
    })().catch((e) => { sock.destroy(); reject(e); });
  });
}

// Save the email in the outbox, then send it in the background.
function queueEmail({ to, subject, text, kind = '', bookingId = null, recipient = null }) {
  const email = String(to || '').trim();
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) return null;
  const id = db.prepare("INSERT INTO outbox (to_email, subject, body, kind, booking_id, status, channel, recipient) VALUES (?, ?, ?, ?, ?, ?, 'email', ?)")
    .run(email, subject, text, kind, bookingId, enabled() ? 'queued' : 'held', recipient).lastInsertRowid;
  if (enabled()) {
    smtpSend({ to: email, subject, text })
      .then(() => db.prepare("UPDATE outbox SET status = 'sent', sent_at = datetime('now'), error = NULL WHERE id = ?").run(id))
      .catch((e) => db.prepare("UPDATE outbox SET status = 'failed', error = ? WHERE id = ?").run(String(e.message).slice(0, 300), id));
  }
  return id;
}

// Text messages: saved in the outbox. Sending needs a texting service (for example Twilio), not connected yet.
// Texts go out through Twilio once these three are set on Render: TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM.
const TW_SID = process.env.TWILIO_ACCOUNT_SID || '';
const TW_TOKEN = process.env.TWILIO_AUTH_TOKEN || '';
const TW_FROM = process.env.TWILIO_FROM || '';
const TW_BASE = process.env.TWILIO_API_BASE || 'https://api.twilio.com';
const textEnabled = () => !!(TW_SID && TW_TOKEN && TW_FROM) && process.env.TEXT_OFF !== '1';

// US numbers to +1XXXXXXXXXX; numbers already written with + are kept.
function e164(phone) {
  const raw = String(phone || '').trim();
  const d = raw.replace(/\D/g, '');
  if (raw.startsWith('+') && d.length >= 8) return '+' + d;
  if (d.length === 10) return '+1' + d;
  if (d.length === 11 && d[0] === '1') return '+' + d;
  return null;
}

async function twilioSend(to, body) {
  const r = await fetch(`${TW_BASE}/2010-04-01/Accounts/${TW_SID}/Messages.json`, {
    method: 'POST',
    headers: { Authorization: 'Basic ' + Buffer.from(`${TW_SID}:${TW_TOKEN}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ To: to, From: TW_FROM, Body: body }).toString(),
    signal: AbortSignal.timeout(20000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.message ? `Twilio: ${j.message}` : `Twilio error ${r.status}`);
  return j.sid;
}

// Save the text in the outbox, then send it in the background (or hold it until Twilio is connected).
function queueText({ to, text, kind = '', bookingId = null, recipient = null }) {
  const num = e164(to);
  if (!num) return null;
  const on = textEnabled();
  const id = db.prepare("INSERT INTO outbox (to_email, subject, body, kind, booking_id, status, channel, recipient) VALUES (?, ?, ?, ?, ?, ?, 'text', ?)")
    .run(String(to).trim(), 'Text message', text, kind, bookingId, on ? 'queued' : 'held', recipient).lastInsertRowid;
  if (on) {
    twilioSend(num, text)
      .then(() => db.prepare("UPDATE outbox SET status = 'sent', sent_at = datetime('now'), error = NULL WHERE id = ?").run(id))
      .catch((e) => db.prepare("UPDATE outbox SET status = 'failed', error = ? WHERE id = ?").run(String(e.message).slice(0, 300), id));
  }
  return id;
}

// Checks that an incoming webhook really came from Twilio (X-Twilio-Signature).
function twilioSignatureOk(fullUrl, params, signature) {
  if (!TW_TOKEN || !signature) return false;
  const data = fullUrl + Object.keys(params).sort().map((k) => k + params[k]).join('');
  const want = crypto.createHmac('sha1', TW_TOKEN).update(data, 'utf8').digest('base64');
  const a = Buffer.from(want), b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = { queueEmail, queueText, enabled, textEnabled, e164, twilioSignatureOk, FROM_EMAIL, smtpSend };
