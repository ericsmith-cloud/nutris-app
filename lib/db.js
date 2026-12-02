// Database: one SQLite file, built into Node (no packages to install).
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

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

module.exports = db;
