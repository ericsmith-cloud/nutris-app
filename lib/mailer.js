// Sends email from the office inbox over SMTP (TLS, port 465). No packages.
// Turn on by setting SMTP_PASS on Render (a Google App Password for the office account).
// Until then every email is saved in the outbox as "Held" and nothing leaves the app.
const tls = require('node:tls');
const crypto = require('node:crypto');
const db = require('./db');
const gmail = require('./gmail');

const FROM_EMAIL = process.env.OFFICE_EMAIL || 'WeDoDMEs@nutrisconsulting.com';
const FROM_NAME = 'Nutris Legal Nurse Consultants';
const HOST = process.env.SMTP_HOST || 'smtp.gmail.com';
const PORT = Number(process.env.SMTP_PORT || 465);
const USER = process.env.SMTP_USER || FROM_EMAIL;
const PASS = process.env.SMTP_PASS || '';
// Email goes out through the connected Gmail account when there is one, otherwise through SMTP with an app password.
const enabled = () => (gmail.connected() || !!PASS) && process.env.EMAIL_OFF !== '1';
const via = () => (gmail.connected() ? 'gmail' : PASS ? 'smtp' : 'none');

// Every email goes out in two forms: plain text, and a branded HTML version built from that same text.
// Blocks are separated by blank lines. "Label: value" lines become a details table, "• " lines a list,
// a line that is only a link becomes a button, and the "Thank you," block becomes the footer.
const escHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function brandHtml(text, subject = '') {
  const F = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;";
  const linkify = (s) => escHtml(s).replace(/(https?:\/\/[^\s<]+[^\s<.,)])/g, '<a href="$1" style="color:#0086B8;">$1</a>');
  const blocks = String(text || '').replace(/\r/g, '').split(/\n{2,}/).map((x) => x.trim()).filter(Boolean);
  let footer = '', thanks = 'Thank you for choosing Nutris';
  const parts = [];
  for (const blk of blocks) {
    const lines = blk.split('\n');
    if (/^Thank you(,| for choosing Nutris)?$/i.test(lines[0])) { thanks = /choosing/i.test(lines[0]) ? 'Thank you for choosing Nutris' : 'Thank you,'; footer = lines.slice(1).map(linkify).join('<br>'); continue; }
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const ln = lines[i];
      if (/^https?:\/\/\S+$/.test(ln)) {
        const label = /\/u\/[a-f0-9]{16,}/.test(ln) ? 'Click here to add documents' : /\/nurse\//.test(ln) ? 'Open in the Nutris app' : /\/firm\//.test(ln) ? 'Open your Nutris account' : 'Open link';
        out.push(`<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 4px;"><tr><td style="background:#00AFEF;border-radius:8px;"><a href="${escHtml(ln)}" style="display:inline-block;padding:12px 22px;${F}font-size:15px;font-weight:700;color:#0B1720;text-decoration:none;">${label}</a></td></tr></table>`);
        i++; continue;
      }
      if (/^• /.test(ln)) {
        const items = [];
        while (i < lines.length && /^• /.test(lines[i])) items.push(lines[i++].slice(2));
        out.push(`<ul style="margin:4px 0 4px 0;padding-left:20px;">${items.map((x) => `<li style="margin:4px 0;">${linkify(x)}</li>`).join('')}</ul>`);
        continue;
      }
      if (/^[A-Z][A-Za-z' ]{1,22}: \S/.test(ln)) {
        const rows = [];
        while (i < lines.length && /^[A-Z][A-Za-z' ]{1,22}: \S/.test(lines[i])) { const k = lines[i].indexOf(': '); rows.push([lines[i].slice(0, k), lines[i].slice(k + 2)]); i++; }
        out.push(`<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:6px 0;background:#F5F7F9;border:1px solid #E3E8ED;border-radius:10px;"><tr><td style="padding:10px 16px;"><table role="presentation" cellpadding="0" cellspacing="0" width="100%">${rows.map(([k, v]) => `<tr><td style="${F}font-size:13px;color:#667480;padding:5px 12px 5px 0;white-space:nowrap;vertical-align:top;width:1%;">${escHtml(k)}</td><td style="${F}font-size:15px;color:#16212B;font-weight:600;padding:5px 0;vertical-align:top;">${linkify(v)}</td></tr>`).join('')}</table></td></tr></table>`);
        continue;
      }
      if (/^[A-Z].{2,60}:$/.test(ln)) { out.push(`<div style="font-weight:700;color:#0B1720;margin-top:4px;">${escHtml(ln)}</div>`); i++; continue; }
      const para = [];
      while (i < lines.length && !/^https?:\/\/\S+$/.test(lines[i]) && !/^• /.test(lines[i]) && !/^[A-Z][A-Za-z' ]{1,22}: \S/.test(lines[i]) && !/^[A-Z].{2,60}:$/.test(lines[i])) para.push(lines[i++]);
      if (para.length) out.push(`<div>${para.map(linkify).join('<br>')}</div>`);
      else { out.push(`<div>${linkify(ln)}</div>`); i++; }
    }
    parts.push(`<tr><td style="${F}font-size:15px;line-height:1.55;color:#16212B;padding:0 0 14px;">${out.join('')}</td></tr>`);
  }
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#EEF2F5;">
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="background:#EEF2F5;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:600px;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #E3E8ED;">
<tr><td style="background:#0B1720;padding:18px 28px;border-bottom:4px solid #00AFEF;${F}"><span style="font-size:22px;font-weight:800;color:#ffffff;letter-spacing:.2px;">Nutris</span><span style="font-size:13px;color:#9FD9F3;padding-left:10px;">Legal Nurse Consultants</span></td></tr>
<tr><td style="padding:26px 28px 8px;"><table role="presentation" cellpadding="0" cellspacing="0" width="100%">${parts.join('')}</table></td></tr>
<tr><td style="padding:16px 28px 22px;border-top:1px solid #E3E8ED;${F}font-size:13px;line-height:1.6;color:#667480;"><strong style="color:#0B1720;font-size:15px;">${thanks}</strong>${footer ? '<br>' + footer : ''}</td></tr>
</table>
<div style="${F}font-size:11px;color:#8A96A1;padding:12px 8px 0;max-width:600px;">This message is about a scheduled medical exam and was sent by Nutris Legal Nurse Consultants. If it reached you by mistake, please reply and let us know.</div>
</td></tr></table></body></html>`;
}

// The complete email as it travels: headers, the plain and branded versions, and any attachments.
function buildMessage({ to, subject, text, html, attachments = [], replyTo = '' }) {
  const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');
  const header = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
  const boundary = 'nutris-' + crypto.randomBytes(12).toString('hex');
  const outer = 'nutris-mix-' + crypto.randomBytes(12).toString('hex');
  return [
    `From: ${header(FROM_NAME)} <${FROM_EMAIL}>`,
    `To: <${to}>`,
    `Reply-To: <${/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(replyTo) ? replyTo : FROM_EMAIL}>`,
    `Subject: ${header(subject)}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${crypto.randomUUID()}@${FROM_EMAIL.split('@')[1]}>`,
    'MIME-Version: 1.0',
    ...(attachments.length ? [`Content-Type: multipart/mixed; boundary="${outer}"`, '', `--${outer}`] : []),
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    b64(text).replace(/.{76}/g, '$&\r\n'),
    `--${boundary}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    b64(html || brandHtml(text, subject)).replace(/.{76}/g, '$&\r\n'),
    `--${boundary}--`,
    ...attachments.flatMap((a) => {
      const name = String(a.filename || 'file').replace(/[\r\n"\\]/g, '_');
      return [`--${outer}`, `Content-Type: ${a.type || 'application/octet-stream'}; name="${header(name)}"`, 'Content-Transfer-Encoding: base64', `Content-Disposition: attachment; filename="${header(name)}"`, '',
        a.data.toString('base64').replace(/.{76}/g, '$&\r\n')];
    }),
    ...(attachments.length ? [`--${outer}--`] : []),
  ].join('\r\n');
}

function smtpSend({ to, subject, text, html, attachments = [], replyTo = '' }) {
  return new Promise((resolve, reject) => {
    const sock = tls.connect({ host: HOST, port: PORT, servername: HOST });
    sock.setEncoding('utf8');
    sock.setTimeout(attachments.length ? 180000 : 20000, () => { sock.destroy(); reject(new Error('Email server timed out')); });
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
    const msg = buildMessage({ to, subject, text, html, attachments, replyTo });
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
function queueEmail({ to, subject, text, kind = '', bookingId = null, recipient = null, attachments = [], replyTo = '' }) {
  const email = String(to || '').trim();
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) return null;
  const id = db.prepare("INSERT INTO outbox (to_email, subject, body, kind, booking_id, status, channel, recipient) VALUES (?, ?, ?, ?, ?, ?, 'email', ?)")
    .run(email, subject, text, kind, bookingId, enabled() ? 'queued' : 'held', recipient).lastInsertRowid;
  if (enabled()) {
    const go = gmail.connected()
      ? gmail.send(buildMessage({ to: email, subject, text, attachments, replyTo })).then((r) => { db.prepare('UPDATE outbox SET gmail_thread = ? WHERE id = ?').run(r.threadId || null, id); })
      : smtpSend({ to: email, subject, text, attachments, replyTo });
    go.then(() => db.prepare("UPDATE outbox SET status = 'sent', sent_at = datetime('now'), error = NULL WHERE id = ?").run(id))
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

const sendNow = (m) => (gmail.connected() ? gmail.send(buildMessage(m)) : smtpSend(m));
module.exports = { sendNow, via, buildMessage, brandHtml, queueEmail, queueText, enabled, textEnabled, e164, twilioSignatureOk, FROM_EMAIL, smtpSend };
