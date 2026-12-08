// Minimal ZIP writer (stored, no compression) that streams files from disk: used for "Download all".
const fs = require('node:fs');

const TABLE = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c; });
const crcUpdate = (crc, buf) => { for (let i = 0; i < buf.length; i++) crc = TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8); return crc; };

function crcOfFile(file) {
  return new Promise((resolve, reject) => {
    let crc = -1, size = 0;
    fs.createReadStream(file).on('data', (b) => { crc = crcUpdate(crc, b); size += b.length; }).on('end', () => resolve({ crc: (crc ^ -1) >>> 0, size })).on('error', reject);
  });
}
const pipeFile = (file, out) => new Promise((resolve, reject) => { const r = fs.createReadStream(file); r.on('end', resolve).on('error', reject); r.pipe(out, { end: false }); });

// entries: [{ name, path }]. Writes a zip to the response stream.
async function streamZip(out, entries) {
  const central = []; let offset = 0;
  const used = new Set();
  for (const e of entries) {
    if (!fs.existsSync(e.path)) continue;
    let name = e.name.replace(/[\\/:*?"<>|]+/g, '_');
    for (let i = 2; used.has(name); i++) name = e.name.replace(/(\.[^.]*)?$/, ` (${i})$1`);
    used.add(name);
    const { crc, size } = await crcOfFile(e.path);
    const nameBuf = Buffer.from(name, 'utf8');
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(0, 8);
    h.writeUInt32LE(0, 10); h.writeUInt32LE(crc, 14); h.writeUInt32LE(size, 18); h.writeUInt32LE(size, 22);
    h.writeUInt16LE(nameBuf.length, 26); h.writeUInt16LE(0, 28);
    out.write(h); out.write(nameBuf); await pipeFile(e.path, out);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(0, 10);
    c.writeUInt32LE(0, 12); c.writeUInt32LE(crc, 16); c.writeUInt32LE(size, 20); c.writeUInt32LE(size, 24);
    c.writeUInt16LE(nameBuf.length, 28); c.writeUInt32LE(offset, 42);
    central.push(Buffer.concat([c, nameBuf]));
    offset += 30 + nameBuf.length + size;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length, 8); end.writeUInt16LE(central.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  out.write(cd); out.end(end);
}

module.exports = { streamZip };
