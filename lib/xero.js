'use strict';
// Xero link (office only): sends our invoices into Xero and reads back whether they were paid.
// Keys live in Render (XERO_CLIENT_ID, XERO_CLIENT_SECRET). The sign-in tokens Xero gives us are
// stored encrypted in the database. Nothing here deletes or voids anything in Xero.
const crypto = require('node:crypto');
const db = require('./db');
const { currentTZ } = require('./util');

const LOGIN = process.env.XERO_LOGIN_BASE || 'https://login.xero.com';
const IDENTITY = process.env.XERO_IDENTITY_BASE || 'https://identity.xero.com';
const API = process.env.XERO_API_BASE || 'https://api.xero.com';
// Granular scopes (required for Xero apps created after 2 March 2026).
const SCOPES = 'offline_access accounting.invoices accounting.contacts accounting.settings.read';

const clientId = () => process.env.XERO_CLIENT_ID || '';
const clientSecret = () => process.env.XERO_CLIENT_SECRET || '';
const configured = () => !!(clientId() && clientSecret());

const get = (k) => { const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(k); return r ? r.value : ''; };
const set = (k, v) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, String(v == null ? '' : v));

// ----- token storage (AES-256-GCM, key from SESSION_SECRET) -----
const key = () => crypto.createHash('sha256').update(`xero:${process.env.SESSION_SECRET || 'dev-secret'}`).digest();
function seal(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), body].map((b) => b.toString('base64')).join('.');
}
function unseal(text) {
  try {
    const [iv, tag, body] = String(text || '').split('.').map((x) => Buffer.from(x, 'base64'));
    const d = crypto.createDecipheriv('aes-256-gcm', key(), iv);
    d.setAuthTag(tag);
    return JSON.parse(Buffer.concat([d.update(body), d.final()]).toString('utf8'));
  } catch { return null; }
}
const tokens = () => unseal(get('xero_tokens'));
const connected = () => configured() && !!tokens() && !!get('xero_tenant_id');

function status() {
  return {
    configured: configured(), connected: connected(), org: get('xero_tenant_name'), orgs: JSON.parse(get('xero_tenants') || '[]'), tenantId: get('xero_tenant_id'),
    mode: get('xero_mode') === 'AUTHORISED' ? 'AUTHORISED' : 'DRAFT', account: get('xero_account'), terms: Number(get('xero_terms') || 30) || 30,
    auto: get('xero_auto') !== '0', lastSync: get('xero_last_sync'), lastError: get('xero_last_error'), connectedAt: get('xero_connected_at'),
  };
}

// ----- sign-in with Xero (OAuth 2.0 authorization code) -----
const redirectUri = (base) => `${base}/xero/callback`;
function authUrl(base) {
  const state = crypto.randomBytes(16).toString('hex');
  set('xero_state', `${state}.${Date.now()}`);
  const q = new URLSearchParams({ response_type: 'code', client_id: clientId(), redirect_uri: redirectUri(base), scope: SCOPES, state });
  return `${LOGIN}/identity/connect/authorize?${q}`;
}
async function tokenCall(params) {
  const r = await fetch(`${IDENTITY}/connect/token`, {
    method: 'POST',
    headers: { Authorization: 'Basic ' + Buffer.from(`${clientId()}:${clientSecret()}`).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`Xero sign-in failed (${r.status}${j.error ? ': ' + j.error : ''})`);
  set('xero_tokens', seal({ access: j.access_token, refresh: j.refresh_token, expires: Date.now() + (Number(j.expires_in) || 1800) * 1000 }));
  return j.access_token;
}
async function finishConnect(code, state, base) {
  const [saved, at] = get('xero_state').split('.');
  set('xero_state', '');
  if (!state || state !== saved || Date.now() - Number(at) > 15 * 60 * 1000) throw new Error('That Xero sign-in link expired. Click Connect to Xero again.');
  const access = await tokenCall({ grant_type: 'authorization_code', code, redirect_uri: redirectUri(base) });
  const r = await fetch(`${API}/connections`, { headers: { Authorization: `Bearer ${access}`, Accept: 'application/json' } });
  const list = (await r.json().catch(() => [])) || [];
  const orgs = (Array.isArray(list) ? list : []).filter((c) => c.tenantType === 'ORGANISATION').map((c) => ({ id: c.tenantId, name: c.tenantName }));
  if (!orgs.length) throw new Error('Xero did not share a company with this app. Connect again and pick the company.');
  set('xero_tenants', JSON.stringify(orgs));
  const keep = orgs.find((o) => o.id === get('xero_tenant_id')) || orgs[0];
  set('xero_tenant_id', keep.id); set('xero_tenant_name', keep.name);
  set('xero_connected_at', new Date().toISOString()); set('xero_last_error', '');
  return keep;
}
function chooseOrg(id) {
  const o = JSON.parse(get('xero_tenants') || '[]').find((x) => x.id === id);
  if (o) { set('xero_tenant_id', o.id); set('xero_tenant_name', o.name); set('xero_account', ''); }
  return o;
}
function disconnect() { ['xero_tokens', 'xero_tenant_id', 'xero_tenant_name', 'xero_tenants', 'xero_state'].forEach((k) => set(k, '')); }

let refreshing = null;
async function accessToken() {
  const t = tokens();
  if (!t) throw new Error('Xero is not connected.');
  if (t.expires - Date.now() > 90 * 1000) return t.access;
  if (!refreshing) {
    refreshing = tokenCall({ grant_type: 'refresh_token', refresh_token: t.refresh })
      .catch((e) => { set('xero_last_error', 'Xero needs to be connected again (the sign-in expired).'); throw e; })
      .finally(() => { refreshing = null; });
  }
  return refreshing;
}
async function api(method, pathname, body) {
  const access = await accessToken();
  const r = await fetch(`${API}/api.xro/2.0/${pathname}`, {
    method,
    headers: { Authorization: `Bearer ${access}`, 'Xero-tenant-id': get('xero_tenant_id'), Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const msgs = [];
    for (const el of j.Elements || []) for (const v of el.ValidationErrors || []) msgs.push(v.Message);
    for (const inv of j.Invoices || []) for (const v of inv.ValidationErrors || []) msgs.push(v.Message);
    throw new Error(msgs.length ? [...new Set(msgs)].join(' ') : (j.Detail || j.Message || j.Title || `Xero answered ${r.status}`));
  }
  return j;
}

// Income accounts, for the "which account do invoices go to" picker.
async function revenueAccounts() {
  const j = await api('GET', 'Accounts?where=' + encodeURIComponent('Type=="REVENUE"&&Status=="ACTIVE"'));
  return (j.Accounts || []).filter((a) => a.Code).map((a) => ({ code: a.Code, name: a.Name }));
}

// ----- invoices -----
let hooks = { logEvent: () => {}, feeNumber: (x) => x };
function register(h) { hooks = { ...hooks, ...h }; }

const ymd = (d) => d.toLocaleDateString('en-CA', { timeZone: currentTZ() });
function invoiceFor(id) {
  const b = db.prepare('SELECT * FROM bookings WHERE id = ?').get(id);
  if (!b) return null;
  let items = db.prepare('SELECT * FROM invoice_items WHERE booking_id = ? ORDER BY sort, id').all(id);
  const fee = Number(hooks.feeNumber(b.fee)) || 0;
  if (!items.length && fee) items = [{ name: 'Certified nurse observer: defense medical exam', qty: 1, price: fee }];
  if (!b.invoice_number) { b.invoice_number = `N-${id}`; db.prepare('UPDATE bookings SET invoice_number = ? WHERE id = ?').run(b.invoice_number, id); }
  return { b, items, total: items.reduce((n, x) => n + x.qty * x.price, 0) };
}

// Create the invoice in Xero, or update it if it is already there. Never deletes or voids.
async function pushInvoice(id) {
  const inv = invoiceFor(id);
  if (!inv) throw new Error('Job not found.');
  const { b, items, total } = inv;
  const fail = (m) => { db.prepare('UPDATE bookings SET xero_error = ? WHERE id = ?').run(m, id); throw new Error(m); };
  if (!connected()) fail('Xero is not connected.');
  if (!items.length || !total) fail('Add a fee or invoice lines first.');
  const contact = String(b.law_firm || b.requested_by || '').trim();
  if (!contact) fail('Add the law firm name first.');
  if (['PAID', 'VOIDED', 'DELETED'].includes(b.xero_status)) throw new Error(`This invoice is ${b.xero_status.toLowerCase()} in Xero, so it can no longer be changed from here.`);
  const s = status();
  const mode = s.mode === 'AUTHORISED' && s.account ? 'AUTHORISED' : 'DRAFT';
  const date = b.invoice_sent_at ? new Date(String(b.invoice_sent_at).replace(' ', 'T') + 'Z') : new Date();
  const due = new Date(date.getTime() + s.terms * 86400000);
  const payload = {
    Type: 'ACCREC',
    Contact: { Name: contact, ...(b.requested_email ? { EmailAddress: b.requested_email } : {}) },
    Date: ymd(date), DueDate: ymd(due),
    InvoiceNumber: b.invoice_number,
    Reference: `${b.client_name || 'DME'} · exam ${b.dme_date}`.slice(0, 250),
    LineAmountTypes: 'NoTax',
    Status: mode,
    LineItems: items.map((x) => ({ Description: String(x.name).slice(0, 3900), Quantity: x.qty, UnitAmount: Number(x.price), ...(s.account ? { AccountCode: s.account } : {}) })),
    ...(b.xero_invoice_id ? { InvoiceID: b.xero_invoice_id } : {}),
  };
  let out;
  try {
    const j = await api('POST', `Invoices${b.xero_invoice_id ? '/' + b.xero_invoice_id : ''}?summarizeErrors=false`, { Invoices: [payload] });
    out = (j.Invoices || [])[0];
    if (!out || !out.InvoiceID) throw new Error('Xero did not confirm the invoice.');
    if (out.StatusAttributeString === 'ERROR') throw new Error((out.ValidationErrors || []).map((v) => v.Message).join(' ') || 'Xero rejected the invoice.');
  } catch (e) { fail(e.message); }
  db.prepare("UPDATE bookings SET xero_invoice_id = ?, xero_status = ?, xero_amount_due = ?, xero_synced_at = datetime('now'), xero_error = NULL WHERE id = ?")
    .run(out.InvoiceID, out.Status || mode, out.AmountDue != null ? Number(out.AmountDue) : null, id);
  hooks.logEvent(id, `Invoice ${b.invoice_number} ${b.xero_invoice_id ? 'updated in' : 'sent to'} Xero (${String(out.Status || mode).toLowerCase()})`);
  return { number: b.invoice_number, status: out.Status || mode, updated: !!b.xero_invoice_id };
}

// Read back the state of every invoice we sent: paid ones get marked Paid here too.
async function sync() {
  if (!connected()) return { checked: 0, paid: 0 };
  const rows = db.prepare("SELECT id, xero_invoice_id, xero_status, paid_at, invoice_number FROM bookings WHERE xero_invoice_id IS NOT NULL AND (xero_status IS NULL OR xero_status NOT IN ('PAID', 'VOIDED', 'DELETED') OR paid_at IS NULL)").all();
  let paid = 0;
  for (let i = 0; i < rows.length; i += 40) {
    const chunk = rows.slice(i, i + 40);
    const j = await api('GET', `Invoices?IDs=${chunk.map((r) => r.xero_invoice_id).join(',')}`);
    const byId = new Map((j.Invoices || []).map((x) => [x.InvoiceID, x]));
    for (const r of chunk) {
      const x = byId.get(r.xero_invoice_id);
      if (!x) continue;
      db.prepare("UPDATE bookings SET xero_status = ?, xero_amount_due = ?, xero_synced_at = datetime('now') WHERE id = ?").run(x.Status, x.AmountDue != null ? Number(x.AmountDue) : null, r.id);
      if (x.Status === 'PAID' && !r.paid_at) {
        db.prepare("UPDATE bookings SET paid_at = datetime('now') WHERE id = ?").run(r.id);
        hooks.logEvent(r.id, `Invoice ${r.invoice_number || ''} was paid in Xero, marked as paid here`.replace('  ', ' '));
        paid++;
      }
    }
  }
  set('xero_last_sync', new Date().toISOString()); set('xero_last_error', '');
  return { checked: rows.length, paid };
}

function start() {
  const tick = () => { if (connected()) sync().catch((e) => { set('xero_last_error', e.message); console.error('Xero sync failed:', e.message); }); };
  setTimeout(tick, 60 * 1000).unref();
  setInterval(tick, 30 * 60 * 1000).unref();
}

const openLink = (invoiceId) => `https://go.xero.com/AccountsReceivable/View.aspx?InvoiceID=${encodeURIComponent(invoiceId)}`;

module.exports = { configured, connected, status, authUrl, finishConnect, chooseOrg, disconnect, revenueAccounts, pushInvoice, sync, start, register, redirectUri, openLink, set, SCOPES };
