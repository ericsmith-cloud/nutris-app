// Database: one SQLite file, built into Node (no packages to install).
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'nutris.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS nurses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  phone TEXT,
  state TEXT NOT NULL,
  city TEXT,
  priority INTEGER NOT NULL DEFAULT 99,
  weekly_promise INTEGER NOT NULL DEFAULT 0,
  radius_miles INTEGER,
  active INTEGER NOT NULL DEFAULT 1,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  dme_date TEXT NOT NULL,
  dme_time TEXT,
  law_firm TEXT,
  requested_by TEXT,
  client_name TEXT NOT NULL,
  client_phone TEXT,
  address TEXT,
  city TEXT,
  state TEXT NOT NULL,
  doctor TEXT,
  demand_status TEXT NOT NULL DEFAULT 'Don''t have it',
  response_status TEXT NOT NULL DEFAULT 'Don''t have it',
  nurse_id INTEGER REFERENCES nurses(id) ON DELETE SET NULL,
  client_called INTEGER NOT NULL DEFAULT 0,
  summary_sent INTEGER NOT NULL DEFAULT 0,
  cancelled INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_bookings_date ON bookings(dme_date);
`);

db.exec(`
CREATE TABLE IF NOT EXISTS firms (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  contact_name TEXT,
  email TEXT,
  phone TEXT,
  token TEXT NOT NULL UNIQUE,
  is_general INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  filename TEXT NOT NULL,
  stored TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  uploaded_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

// Add columns to databases created by an earlier version.
const pendingColumns = [];
function addColumn(table, col, def) {
  // On a brand-new database a column can be listed before its table is created further down: hold it and add it at the end.
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table)) { pendingColumns.push([table, col, def]); return; }
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
}
addColumn('bookings', 'requested_email', 'TEXT');
addColumn('bookings', 'firm_id', 'INTEGER');
addColumn('bookings', 'source', "TEXT NOT NULL DEFAULT 'staff'");
addColumn('bookings', 'date_received', 'TEXT');
addColumn('bookings', 'language', 'TEXT');
addColumn('bookings', 'fee', 'TEXT');
addColumn('bookings', 'missing_info', 'TEXT');
addColumn('bookings', 'invoice_approved', 'INTEGER NOT NULL DEFAULT 0');
addColumn('bookings', 'report_received', 'INTEGER NOT NULL DEFAULT 0');
addColumn('bookings', 'invoice_number', 'TEXT');
addColumn('bookings', 'client_email', 'TEXT');
addColumn('bookings', 'nurse_notes', 'TEXT');
addColumn('bookings', 'client_called_at', 'TEXT');
addColumn('bookings', 'folder_sent', 'INTEGER NOT NULL DEFAULT 0');
addColumn('bookings', 'marked_complete', 'INTEGER NOT NULL DEFAULT 0');
addColumn('bookings', 'nurse_paid', 'INTEGER NOT NULL DEFAULT 0');
addColumn('nurses', 'email', 'TEXT');
addColumn('nurses', 'password_hash', 'TEXT');
addColumn('nurses', 'invite_token', 'TEXT');
addColumn('nurses', 'invite_expires', 'TEXT');
addColumn('nurses', 'session_version', 'INTEGER NOT NULL DEFAULT 0');
addColumn('nurses', 'last_login', 'TEXT');

db.exec(`
CREATE TABLE IF NOT EXISTS time_off (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nurse_id INTEGER NOT NULL REFERENCES nurses(id) ON DELETE CASCADE,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  note TEXT,
  added_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_time_off_nurse ON time_off(nurse_id, end_date);
CREATE TABLE IF NOT EXISTS exam_notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  nurse_id INTEGER,
  author TEXT NOT NULL,
  body TEXT NOT NULL,
  read_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_exam_notes_booking ON exam_notes(booking_id, created_at);
`);

// Law firm accounts. A new account is 'pending' until the office links it to a firm.
db.exec(`
CREATE TABLE IF NOT EXISTS firm_users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  firm_id INTEGER REFERENCES firms(id),
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  phone TEXT,
  firm_name TEXT,
  password_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  session_version INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_login TEXT
);
-- Every email the app sends (or holds until email is set up).
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  to_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  kind TEXT,
  booking_id INTEGER,
  status TEXT NOT NULL DEFAULT 'queued',
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  sent_at TEXT
);
`);
addColumn('bookings', 'firm_user_id', 'INTEGER');
addColumn('outbox', 'channel', "TEXT NOT NULL DEFAULT 'email'");
addColumn('outbox', 'recipient', 'TEXT');
addColumn('outbox', 'gmail_thread', 'TEXT');
// Text-message consent: law-firm contact (box on the booking form), client (agreed when asked, ticked by staff), nurse.
addColumn('bookings', 'requested_phone', 'TEXT');
addColumn('bookings', 'requested_sms_at', 'TEXT');
addColumn('bookings', 'client_sms_ok', 'INTEGER NOT NULL DEFAULT 0');
addColumn('nurses', 'sms_consent_at', 'TEXT');
addColumn('nurse_signups', 'sms_consent', 'INTEGER NOT NULL DEFAULT 0');
// Office-made logins: a temporary password that must be changed at first sign-in.
addColumn('nurses', 'must_change', 'INTEGER NOT NULL DEFAULT 0');
addColumn('firm_users', 'must_change', 'INTEGER NOT NULL DEFAULT 0');
addColumn('firm_users', 'temp_expires', 'TEXT');
addColumn('nurses', 'temp_expires', 'TEXT');
// Booking page like ServiceM8's job card: team notes in an activity feed, invoice lines, billing.
db.exec(`
CREATE TABLE IF NOT EXISTS booking_activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL REFERENCES bookings(id),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS invoice_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL REFERENCES bookings(id),
  code TEXT, name TEXT NOT NULL, qty REAL NOT NULL DEFAULT 1, price REAL NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0
);`);
db.exec(`CREATE TABLE IF NOT EXISTS nurse_texts (id INTEGER PRIMARY KEY AUTOINCREMENT, nurse_id INTEGER NOT NULL, day TEXT NOT NULL, body TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')))`);
db.exec(`CREATE TABLE IF NOT EXISTS texts_sent (id INTEGER PRIMARY KEY AUTOINCREMENT, who_key TEXT NOT NULL, day TEXT NOT NULL, body TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')))`);
addColumn('exam_notes', 'party', "TEXT NOT NULL DEFAULT 'nurse'");
addColumn('exam_notes', 'seen_at', 'TEXT');
// Every doctor ever typed on a job, kept forever (even if the job is later deleted), for the Doctor box suggestions.
db.exec(`CREATE TABLE IF NOT EXISTS doctors (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE COLLATE NOCASE, created_at TEXT NOT NULL DEFAULT (datetime('now')))`);
db.learnDoctors = () => {
  try {
    db.exec(`INSERT OR IGNORE INTO doctors (name) SELECT DISTINCT trim(doctor) FROM bookings
      WHERE doctor IS NOT NULL AND length(trim(doctor)) > 2 AND lower(trim(doctor)) NOT IN ('tbd', 'tba', 'n/a', 'none', 'unknown', 'not sure', 'dr', 'dr.', '???')`);
  } catch (e) { console.error('Doctor list:', e.message); }
};
// Law firms, attorneys and requesters ever typed on a job, kept forever for the job form's suggestions. Clients are never kept here.
db.exec(`CREATE TABLE IF NOT EXISTS learned (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, name TEXT NOT NULL, UNIQUE(kind, name COLLATE NOCASE))`);
db.exec(`CREATE TABLE IF NOT EXISTS requesters (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', phone TEXT, firm TEXT, UNIQUE(name COLLATE NOCASE, email COLLATE NOCASE))`);
db.learnPeople = () => {
  try {
    db.exec(`INSERT OR IGNORE INTO learned (kind, name) SELECT DISTINCT 'firm', trim(law_firm) FROM bookings WHERE law_firm IS NOT NULL AND length(trim(law_firm)) > 1`);
    db.exec(`INSERT OR IGNORE INTO learned (kind, name) SELECT DISTINCT 'firm', trim(name) FROM firms WHERE is_general = 0 AND length(trim(name)) > 1`);
    db.exec(`INSERT OR IGNORE INTO learned (kind, name) SELECT DISTINCT 'attorney', trim(attorney_name) FROM bookings WHERE attorney_name IS NOT NULL AND length(trim(attorney_name)) > 2`);
    db.exec(`INSERT INTO requesters (name, email, phone, firm)
      SELECT trim(COALESCE(requested_by, '')), lower(trim(COALESCE(requested_email, ''))), MAX(NULLIF(trim(COALESCE(requested_phone, '')), '')), MAX(NULLIF(trim(COALESCE(law_firm, '')), '')) FROM bookings
      WHERE length(trim(COALESCE(requested_by, ''))) > 1 OR length(trim(COALESCE(requested_email, ''))) > 4
      GROUP BY lower(trim(COALESCE(requested_by, ''))), lower(trim(COALESCE(requested_email, '')))
      ON CONFLICT(name, email) DO UPDATE SET phone = COALESCE(excluded.phone, requesters.phone), firm = COALESCE(excluded.firm, requesters.firm)`);
  } catch (e) { console.error('Learned lists:', e.message); }
};
db.formLists = () => {
  db.learnPeople();
  const names = (kind) => db.prepare('SELECT name FROM learned WHERE kind = ? ORDER BY name COLLATE NOCASE').all(kind).map((r) => r.name);
  return { firms: names('firm'), attorneys: names('attorney'), requesters: db.prepare('SELECT name, email, phone, firm FROM requesters ORDER BY name COLLATE NOCASE').all() };
};
db.doctorNames = () => {
  db.learnDoctors();
  return db.prepare(`SELECT d.name FROM doctors d ORDER BY (SELECT COUNT(*) FROM bookings b WHERE lower(trim(b.doctor)) = lower(d.name)) DESC, d.name COLLATE NOCASE`).all().map((r) => r.name);
};
addColumn('nurses', 'zip', 'TEXT');
addColumn('bookings', 'extra_fees', 'TEXT');
addColumn('bookings', 'xero_invoice_id', 'TEXT');
addColumn('bookings', 'xero_status', 'TEXT');
addColumn('bookings', 'xero_amount_due', 'REAL');
addColumn('bookings', 'xero_synced_at', 'TEXT');
addColumn('bookings', 'xero_error', 'TEXT');
addColumn('bookings', 'billing_address', 'TEXT');
addColumn('bookings', 'work_completed', 'TEXT');
addColumn('bookings', 'invoice_sent_at', 'TEXT');
addColumn('bookings', 'paid_at', 'TEXT');
addColumn('bookings', 'exam_type', 'TEXT');
addColumn('bookings', 'attorney_name', 'TEXT');
// Files removed from a booking are kept here (and on disk) so they can be restored.
db.exec(`CREATE TABLE IF NOT EXISTS deleted_documents (
  id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL, kind TEXT NOT NULL, filename TEXT NOT NULL, stored TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0, uploaded_by TEXT, created_at TEXT, deleted_at TEXT NOT NULL DEFAULT (datetime('now'))
);`);
db.exec(`CREATE TABLE IF NOT EXISTS videos (
  id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, note TEXT, url TEXT, stored TEXT, filename TEXT, size INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);`);
addColumn('videos', 'audience', "TEXT NOT NULL DEFAULT 'both'"); // who can watch besides the office: both | nurse | firm | office
addColumn('bookings', 'upload_token', 'TEXT'); // private link a law firm can use to add letters to this exam without signing in
db.fillUploadTokens = () => db.exec("UPDATE bookings SET upload_token = lower(hex(randomblob(16))) WHERE upload_token IS NULL");
addColumn('bookings', 'zip', 'TEXT');
addColumn('booking_activity', 'kind', "TEXT NOT NULL DEFAULT 'note'"); // 'note' typed by the team, 'event' recorded by the app
addColumn('bookings', 'cell_colors', 'TEXT'); // Hourly sheet highlights: {"field":"magenta"}
// Nurses who create their own account wait here until the office links them to their nurse record.
db.exec(`
CREATE TABLE IF NOT EXISTS nurse_signups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL COLLATE NOCASE,
  phone TEXT,
  state TEXT,
  password_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

db.newToken = () => crypto.randomBytes(9).toString('base64url');

// One general link for firms that are not saved yet.
if (!db.prepare('SELECT 1 FROM firms WHERE is_general = 1').get()) {
  db.prepare("INSERT INTO firms (name, token, is_general) VALUES ('General booking link', ?, 1)").run(db.newToken());
}

db.DATA_DIR = DATA_DIR;
db.DOCS_DIR = path.join(DATA_DIR, 'docs');
fs.mkdirSync(db.DOCS_DIR, { recursive: true });

for (const [t, c, d] of pendingColumns.splice(0)) addColumn(t, c, d);
db.fillUploadTokens();
module.exports = db;
