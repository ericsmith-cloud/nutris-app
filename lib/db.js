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
function addColumn(table, col, def) {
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

db.newToken = () => crypto.randomBytes(9).toString('base64url');

// One general link for firms that are not saved yet.
if (!db.prepare('SELECT 1 FROM firms WHERE is_general = 1').get()) {
  db.prepare("INSERT INTO firms (name, token, is_general) VALUES ('General booking link', ?, 1)").run(db.newToken());
}

db.DATA_DIR = DATA_DIR;
db.DOCS_DIR = path.join(DATA_DIR, 'docs');
fs.mkdirSync(db.DOCS_DIR, { recursive: true });

module.exports = db;
