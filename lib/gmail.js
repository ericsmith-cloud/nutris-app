'use strict';
// "Connect Gmail": the app sends as the office mailbox and reads replies, through a one-time Google sign-in.
// No app password and no 2-Step Verification needed. The app asks Google for two permissions only:
//   send email, and read email. It has no permission to delete, move, label or mark anything in the mailbox.
const crypto = require('node:crypto');
const db = require('./db');

const AUTH = process.env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN = process.env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';
const API = process.env.GMAIL_API_BASE || 'https://gmail.googleapis.com';
const SCOPES = 'https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/gmail.readonly';

const clientId = () => process.env.GOOGLE_CLIENT_ID || '';
const clientSecret = () => process.env.GOOGLE_CLIENT_SECRET || '';
const configured = () => !!(clientId() && clientSecret());
const get = (k) => { const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(k); return r ? r.value : ''; };
const set = (k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, String(v == null ? '' : v));

const key = () => crypto.createHash('sha256').update(`gmail:${process.env.SESSION_SECRET || 'dev-secret'}`).digest();
function seal(obj) {
  const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), body].map((b) => b.toString('base64')).join('.');
}
function unseal(text) {
  try {
    const [iv, tag, body] = String(text || '').split('.').map((x) => Buffer.from(x, 'base64'));
    const d = crypto.createDecipheriv('aes-256-gcm', key(), iv); d.setAuthTag(tag);
    return JSON.parse(Buffer.concat([d.update(body), d.final()]).toString('utf8'));
  } catch { return null; }
}
const tokens = () => unseal(get('gmail_tokens'));
const connected = () => configured() && !!tokens() && !!get('gmail_address');
const status = () => ({ configured: configured(), connected: connected(), address: get('gmail_address'), connectedAt: get('gmail_connected_at'), lastError: get('gmail_last_error'), lastCheck: get('gmail_last_check') });

const redirectUri = (base) => `${base}/gmail/callback`;
function authUrl(base) {
  const state = crypto.randomBytes(16).toString('hex');
  set('gmail_state', `${state}.${Date.now()}`);
  return `${AUTH}?${new URLSearchParams({ client_id: clientId(), redirect_uri: redirectUri(base), response_type: 'code', scope: SCOPES, access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true', state })}`;
}
async function tokenCall(params) {
  const r = await fetch(TOKEN, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: clientId(), client_secret: clientSecret(), ...params }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`Google sign-in failed (${r.status}${j.error ? ': ' + j.error : ''}${j.error_description ? ', ' + j.error_description : ''})`);
  const old = tokens() || {};
  set('gmail_tokens', seal({ access: j.access_token, refresh: j.refresh_token || params.refresh_token || old.refresh, expires: Date.now() + (Number(j.expires_in) || 3600) * 1000 }));
  return j.access_token;
}
async function finishConnect(code, state, base, expectAddress) {
  const [saved, at] = get('gmail_state').split('.');
  set('gmail_state', '');
  if (!state || state !== saved || Date.now() - Number(at) > 15 * 60 * 1000) throw new Error('That Google sign-in link expired. Click Connect Gmail again.');
  const access = await tokenCall({ grant_type: 'authorization_code', code, redirect_uri: redirectUri(base) });
  if (!(tokens() || {}).refresh) throw new Error('Google did not give lasting access. Click Connect Gmail again and tick every box on the Allow screen.');
  const r = await fetch(`${API}/gmail/v1/users/me/profile`, { headers: { Authorization: `Bearer ${access}` } });
  const p = await r.json().catch(() => ({}));
  if (!r.ok || !p.emailAddress) { set('gmail_tokens', ''); throw new Error('Google did not allow sending and reading mail. Click Connect Gmail again and tick both boxes on the Allow screen.'); }
  if (expectAddress && p.emailAddress.toLowerCase() !== String(expectAddress).toLowerCase()) { set('gmail_tokens', ''); throw new Error(`You signed in as ${p.emailAddress}. Sign in as ${expectAddress} instead (use "Use another account" on Google's screen).`); }
  set('gmail_address', p.emailAddress); set('gmail_connected_at', new Date().toISOString()); set('gmail_last_error', '');
  set('gmail_since', String(Math.floor(Date.now() / 1000))); // only read replies that arrive from now on
  return p.emailAddress;
}
function disconnect() { ['gmail_tokens', 'gmail_address', 'gmail_state'].forEach((k) => set(k, '')); }

let refreshing = null;
async function accessToken() {
  const t = tokens();
  if (!t) throw new Error('Gmail is not connected.');
  if (t.expires - Date.now() > 90 * 1000) return t.access;
  if (!refreshing) {
    refreshing = tokenCall({ grant_type: 'refresh_token', refresh_token: t.refresh })
      .catch((e) => { set('gmail_last_error', 'Gmail needs to be connected again. Open Messages, then Automatic messages, and click Connect Gmail.'); throw e; })
      .finally(() => { refreshing = null; });
  }
  return refreshing;
}
async function call(method, pathname, body) {
  const access = await accessToken();
  const r = await fetch(`${API}/gmail/v1/users/me/${pathname}`, { method, headers: { Authorization: `Bearer ${access}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && j.error.message) || `Gmail answered ${r.status}`);
  return j;
}

// Send one finished message (the full email text, already built). Gmail files it in Sent like any other.
async function send(rawMessage) {
  const j = await call('POST', 'messages/send', { raw: Buffer.from(rawMessage, 'utf8').toString('base64url') });
  set('gmail_last_error', '');
  return { id: j.id, threadId: j.threadId };
}

// ----- reading replies -----
db.exec('CREATE TABLE IF NOT EXISTS gmail_seen (id TEXT PRIMARY KEY, at TEXT NOT NULL DEFAULT (datetime(\'now\')))');
const header = (m, name) => { const h = ((m.payload && m.payload.headers) || []).find((x) => String(x.name).toLowerCase() === name); return h ? h.value : ''; };
function plainText(part) {
  if (!part) return '';
  if (part.mimeType === 'text/plain' && part.body && part.body.data) return Buffer.from(part.body.data, 'base64url').toString('utf8');
  for (const p of part.parts || []) { const t = plainText(p); if (t) return t; }
  if (part.mimeType === 'text/html' && part.body && part.body.data) return Buffer.from(part.body.data, 'base64url').toString('utf8').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<br\s*\/?>|<\/p>|<\/div>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  return '';
}
// Keep what the person wrote; drop the quoted copy of our email underneath.
function replyOnly(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  const out = [];
  for (const line of lines) {
    if (/^\s*On .{5,120} wrote:\s*$/i.test(line) || /^\s*-{2,}\s*Original Message\s*-{2,}/i.test(line) || /^\s*From:\s.+/i.test(line) && out.length || /^_{5,}\s*$/.test(line)) break;
    if (/^\s*>/.test(line)) continue;
    out.push(line);
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, 4000);
}
const addressOf = (from) => { const m = /<([^>]+)>/.exec(from || ''); return (m ? m[1] : String(from || '')).trim().toLowerCase(); };

let onReply = () => {};
function register(h) { if (h.onReply) onReply = h.onReply; }

// Look for replies to emails the app sent. Only conversations the app started are opened; nothing else in the inbox is read.
async function check() {
  if (!connected()) return { found: 0 };
  const since = Number(get('gmail_since')) || Math.floor(Date.now() / 1000) - 86400;
  const mine = String(get('gmail_address')).toLowerCase();
  const list = await call('GET', `messages?${new URLSearchParams({ q: `in:inbox after:${since - 120}`, maxResults: '100' })}`);
  let found = 0;
  for (const m of list.messages || []) {
    if (db.prepare('SELECT 1 FROM gmail_seen WHERE id = ?').get(m.id)) continue;
    const sent = db.prepare("SELECT * FROM outbox WHERE gmail_thread = ? AND booking_id IS NOT NULL ORDER BY id DESC LIMIT 1").get(m.threadId);
    if (!sent) continue; // not a reply to something the app sent: leave it alone, unread and unopened
    const full = await call('GET', `messages/${m.id}?format=full`);
    db.prepare('INSERT OR IGNORE INTO gmail_seen (id) VALUES (?)').run(m.id);
    const from = addressOf(header(full, 'from'));
    if (!from || from === mine) continue;
    const text = replyOnly(plainText(full.payload));
    if (!text) continue;
    try { onReply({ bookingId: sent.booking_id, from, fromName: header(full, 'from').replace(/<[^>]+>/, '').replace(/"/g, '').trim(), subject: header(full, 'subject'), text, sentTo: sent.to_email }); found++; } catch (e) { console.error('Email reply:', e.message); }
  }
  set('gmail_since', String(Math.floor(Date.now() / 1000))); set('gmail_last_check', new Date().toISOString());
  return { found };
}
function start() {
  const tick = () => { if (connected()) check().catch((e) => { set('gmail_last_error', e.message); console.error('Gmail check failed:', e.message); }); };
  setTimeout(tick, 45 * 1000).unref();
  setInterval(tick, 2 * 60 * 1000).unref();
}

module.exports = { configured, connected, status, authUrl, finishConnect, disconnect, send, check, start, register, redirectUri, replyOnly, SCOPES };
