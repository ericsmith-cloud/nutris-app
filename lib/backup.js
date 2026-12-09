// Backups. Every night the app writes a clean, complete copy of the database to the disk's backups folder and keeps
// the last 14. Render also snapshots the whole disk daily, so those nightly copies are inside its snapshots too.
// The office can download a copy (database only, or database plus every uploaded file) to keep somewhere else.
const fs = require('node:fs');
const path = require('node:path');
const db = require('./db');
const { TZ } = require('./util');

const DIR = path.join(db.DATA_DIR, 'backups');
fs.mkdirSync(DIR, { recursive: true });
const KEEP = 14;
const businessDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

function list() {
  return fs.readdirSync(DIR).filter((f) => /^nutris-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort().reverse()
    .map((f) => { const st = fs.statSync(path.join(DIR, f)); return { name: f, day: f.slice(7, 17), size: st.size, at: st.mtime.toISOString().replace('T', ' ').slice(0, 19) }; });
}

// Writes today's copy (replacing an earlier one from the same day) and trims old ones. Returns the file path.
function make() {
  const file = path.join(DIR, `nutris-${businessDay()}.db`);
  const tmp = `${file}.tmp`;
  try { fs.unlinkSync(tmp); } catch (e) { /* none */ }
  db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
  fs.renameSync(tmp, file);
  for (const old of list().slice(KEEP)) { try { fs.unlinkSync(path.join(DIR, old.name)); } catch (e) { /* gone */ } }
  return file;
}

function start() {
  const tick = () => { try { if (!list().some((b) => b.day === businessDay())) make(); } catch (e) { console.error('Backup failed:', e.message); } };
  setTimeout(tick, 15000).unref();
  setInterval(tick, 60 * 60 * 1000).unref();
}

module.exports = { DIR, list, make, start };
