// Live updates for the office: every signed-in office page keeps one open connection (/live).
// When anyone changes something, the others see it within a second or two, with no refresh.
const clients = new Set();
let rev = Date.now();

function stream(req, res) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write(`retry: 3000\ndata: ${JSON.stringify({ t: 'hello', rev })}\n\n`);
  clients.add(res);
  const drop = () => clients.delete(res);
  req.on('close', drop); res.on('error', drop);
}

// ev: { t: 'change', b: bookingId or null }  or  { t: 'cell', b, f, v, color }
function emit(ev) {
  rev += 1;
  const line = `data: ${JSON.stringify({ ...ev, rev })}\n\n`;
  for (const res of clients) { try { res.write(line); } catch (e) { clients.delete(res); } }
}

// Keeps connections open through proxies that close quiet ones.
setInterval(() => { for (const res of clients) { try { res.write(': ping\n\n'); } catch (e) { clients.delete(res); } } }, 25000).unref();

module.exports = { stream, emit, rev: () => rev, count: () => clients.size };
