// Dispatch Board (like ServiceM8's): Day / Week / 2 Weeks / Month, nurse colors, mini calendar, nurse filter,
// and a Jobs list of upcoming exams that still need a nurse. Click any exam to open the booking.
const { esc, today, prettyTime, STATE_NAMES } = require('./util');

// Soft background + strong left edge, one pair per nurse (ServiceM8 style).
const PALETTE = [
  ['#E8EEF9', '#3B5BA5'], ['#F6E6F3', '#B04A9A'], ['#E6F2E6', '#3E8E41'], ['#FBEBDD', '#C26A12'], ['#E3F1F6', '#1E7FA3'],
  ['#F3E8E3', '#9A4E2F'], ['#EEE8F7', '#6A4BB0'], ['#E6F3EF', '#2B8A6E'], ['#FAEFD6', '#A97A00'], ['#EAEFF2', '#4D6B7F'],
  ['#F8E6E8', '#B83A4B'], ['#E9F3DE', '#5A8A1F'], ['#E5ECF6', '#2F5F9E'], ['#F4EBDD', '#8A6436'], ['#EDE6F1', '#7D4E91'], ['#E1F2F2', '#16807F'],
];
const colorOf = (nurseId) => (nurseId ? PALETTE[nurseId % PALETTE.length] : null);

const utc = (ymd) => new Date(ymd + 'T00:00:00Z');
const ymdOf = (d) => d.toISOString().slice(0, 10);
const shift = (ymd, n) => { const d = utc(ymd); d.setUTCDate(d.getUTCDate() + n); return ymdOf(d); };
const weekStart = (ymd) => shift(ymd, -utc(ymd).getUTCDay());
const fmt = (ymd, o) => utc(ymd).toLocaleDateString('en-US', { ...o, timeZone: 'UTC' });
const mins = (t) => { const m = /^(\d{1,2}):(\d{2})/.exec(t || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const DUR = 120; // minutes shown per exam block

// Range of dates a view covers.
function rangeFor(view, date) {
  if (view === 'day') return [date, date];
  if (view === 'week') { const s = weekStart(date); return [s, shift(s, 6)]; }
  if (view === '2w') { const s = weekStart(date); return [s, shift(s, 13)]; }
  const first = date.slice(0, 7) + '-01'; const s = weekStart(first); return [s, shift(s, 41)];
}

// Lay out one day's timed exams side by side where they overlap.
function lanes(list, dur = DUR, global = false) {
  const ev = list.map((b) => ({ b, s: mins(b.dme_time), e: mins(b.dme_time) + dur })).sort((a, z) => a.s - z.s);
  if (global) {
    // Day view (ServiceM8 style): every lane the same width all day; each exam takes the first free lane.
    const ends = [];
    ev.forEach((x) => { let i = ends.findIndex((end) => end <= x.s); if (i < 0) { i = ends.length; ends.push(0); } ends[i] = x.e; x.lane = i; });
    ev.forEach((x) => { x.lanes = Math.max(1, ends.length); });
    return ev;
  }
  const out = []; let cluster = []; let clusterEnd = -1;
  const flush = () => {
    const laneEnds = [];
    cluster.forEach((x) => { let i = laneEnds.findIndex((end) => end <= x.s); if (i < 0) { i = laneEnds.length; laneEnds.push(0); } laneEnds[i] = x.e; x.lane = i; });
    cluster.forEach((x) => { x.lanes = laneEnds.length; out.push(x); });
    cluster = [];
  };
  ev.forEach((x) => { if (cluster.length && x.s >= clusterEnd) flush(); cluster.push(x); clusterEnd = Math.max(clusterEnd, x.e); });
  if (cluster.length) flush();
  return out;
}

function block(b, style = '') {
  const c = colorOf(b.nurse_id);
  const cls = b.cancelled ? 'dx cx' : b.nurse_id ? 'dx' : 'dx none';
  const st = c ? `--bg:${c[0]};--ed:${c[1]};` : '';
  const who = b.nurse_id ? esc(b.nurse_name) : 'Needs nurse';
  return `<a class="${cls}" href="/bookings/${b.id}" style="${st}${style}" title="${esc(prettyTime(b.dme_time))} · ${esc(b.law_firm || '')} · ${esc(b.client_name)} · ${esc(b.city || '')} · ${who}${b.cancelled ? ' · Cancelled' : ''}">
<b class="dxt">${esc(prettyTime(b.dme_time) || 'No time')}</b><b class="dxf">${esc(b.law_firm || 'No law firm')}</b><span class="dxp">${esc(b.client_name || 'No client name')}</span><span class="dxc">${esc((b.city || '').toUpperCase())}</span><span class="dxn">(${who})</span></a>`;
}

function timeGrid(days, byDay) {
  const one = days.length === 1;
  const dur = one ? DUR : 50; // week view: shorter blocks so busy days stay readable
  const dayLanes = one ? lanes((byDay[days[0]] || []).filter((b) => mins(b.dme_time) != null), DUR, true) : null;
  const laneCount = one ? Math.max(1, ...dayLanes.map((x) => x.lanes)) : 1;
  const all = days.flatMap((d) => (byDay[d] || []).filter((b) => mins(b.dme_time) != null));
  const startH = Math.min(7, ...all.map((b) => Math.floor(mins(b.dme_time) / 60)));
  const endH = Math.max(19, ...all.map((b) => Math.ceil((mins(b.dme_time) + DUR) / 60)));
  const H = 64; // px per hour
  const height = (endH - startH) * H;
  const t = today();
  const hours = []; for (let h = startH; h < endH; h++) hours.push(h);
  const label = (h) => `${((h + 11) % 12) + 1}${h < 12 ? 'am' : 'pm'}`;
  const untimed = days.map((d) => (byDay[d] || []).filter((b) => mins(b.dme_time) == null));
  const nowTxt = new Date().toLocaleTimeString('en-US', { timeZone: require('./util').currentTZ(), hour: 'numeric', minute: '2-digit' }).replace(' ', '').toLowerCase();
  return `<div class="dgrid${one ? ' one' : ''}" style="--cols:${days.length};${one ? `--minw:${laneCount * 128 + 52}px` : ''}"><div class="dscroll">
<div class="dhead"><div></div>${days.map((d) => `<a class="dday${d === t ? ' today' : ''}" href="?v=day&d=${d}">${one ? `<span class="dbig${d === t ? ' tod' : ''}">${fmt(d, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}${d === t ? ` — Today <small>${nowTxt}</small>` : ''}</span>` : `<span>${fmt(d, { weekday: 'short' })}</span> <b>${utc(d).getUTCDate()}</b>`}</a>`).join('')}</div>
${untimed.some((l) => l.length) ? `<div class="dallday"><div class="dlab">No time</div>${untimed.map((l) => `<div>${l.map((b) => block(b)).join('')}</div>`).join('')}</div>` : ''}
<div class="dbody" style="height:${height}px">
  <div class="dhours">${hours.map((h) => `<div style="height:${H}px">${label(h)}</div>`).join('')}</div>
  ${days.map((d) => `<div class="dcol${d === t ? ' today' : ''}" style="background-size:100% ${H}px">${(one ? dayLanes : lanes((byDay[d] || []).filter((b) => mins(b.dme_time) != null), dur)).map((x) => {
    const top = ((x.s - startH * 60) / 60) * H; const h = (dur / 60) * H - 3;
    return block(x.b, `top:${top}px;height:${h}px;left:calc(${(100 / x.lanes) * x.lane}% + 2px);width:calc(${100 / x.lanes}% - 4px);`);
  }).join('')}${d === t ? (() => { const now = new Date(); const local = new Date(now.toLocaleString('en-US', { timeZone: require('./util').currentTZ() })); const m = local.getHours() * 60 + local.getMinutes(); return m >= startH * 60 && m <= endH * 60 ? `<div class="dnow" style="top:${((m - startH * 60) / 60) * H}px"></div>` : ''; })() : ''}</div>`).join('')}
</div></div></div>`;
}

function monthGrid(days, byDay, month) {
  const t = today();
  return `<div class="dmonth">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => `<div class="dmw">${d}</div>`).join('')}
${days.map((d) => { const l = (byDay[d] || []).sort((a, z) => (a.dme_time || '').localeCompare(z.dme_time || '')); return `<div class="dmd${month && d.slice(0, 7) !== month ? ' other' : ''}${d === t ? ' today' : ''}"><a class="dmn" href="?v=day&d=${d}">${utc(d).getUTCDate()}${l.length ? ` <em>${l.filter((b) => !b.cancelled).length}</em>` : ''}</a>
${l.slice(0, 5).map((b) => { const c = colorOf(b.nurse_id); return `<a class="dmx${b.nurse_id ? '' : ' none'}${b.cancelled ? ' cx' : ''}" href="/bookings/${b.id}" style="${c ? `--bg:${c[0]};--ed:${c[1]}` : ''}" title="${esc(b.client_name)} · ${esc(b.nurse_name || 'Needs nurse')}"><b>${esc((prettyTime(b.dme_time) || '').replace(':00', '').replace(' ', '').toLowerCase())}</b> ${esc(b.law_firm || b.client_name)}</a>`; }).join('')}
${l.length > 5 ? `<a class="dmmore" href="?v=day&d=${d}">+${l.length - 5} more</a>` : ''}</div>`; }).join('')}</div>`;
}

function miniCal(date, view) {
  const first = date.slice(0, 7) + '-01'; const s = weekStart(first); const t = today();
  const prevM = (() => { const d = utc(first); d.setUTCMonth(d.getUTCMonth() - 1); return ymdOf(d); })();
  const nextM = (() => { const d = utc(first); d.setUTCMonth(d.getUTCMonth() + 1); return ymdOf(d); })();
  const cells = []; for (let i = 0; i < 42; i++) { const d = shift(s, i); if (i >= 35 && d.slice(0, 7) !== date.slice(0, 7)) break; cells.push(d); }
  return `<div class="mini"><div class="minih"><a href="?v=${view}&d=${prevM}" aria-label="Previous month">‹</a><b>${fmt(first, { month: 'long', year: 'numeric' })}</b><a href="?v=${view}&d=${nextM}" aria-label="Next month">›</a></div>
<div class="minig">${['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((x) => `<span>${x}</span>`).join('')}${cells.map((d) => `<a href="?v=${view}&d=${d}" class="${d.slice(0, 7) !== date.slice(0, 7) ? 'o ' : ''}${d === t ? 't ' : ''}${d === date ? 'sel' : ''}">${utc(d).getUTCDate()}</a>`).join('')}</div>
<a class="btn ghost small minitoday" href="?v=${view}&d=${t}">Today</a></div>`;
}

function dispatchPage({ view, date, rows, nurses, jobs, shown, away = [] }) {
  const [from, to] = rangeFor(view, date);
  const days = []; for (let d = from; d <= to; d = shift(d, 1)) days.push(d);
  const show = (b) => !shown || (b.nurse_id ? shown.has(b.nurse_id) : shown.has(0));
  const byDay = {}; rows.filter(show).forEach((b) => (byDay[b.dme_date] = byDay[b.dme_date] || []).push(b));
  const step = { day: 1, week: 7, '2w': 14 }[view];
  const prev = step ? shift(date, -step) : (() => { const d = utc(date.slice(0, 7) + '-01'); d.setUTCMonth(d.getUTCMonth() - 1); return ymdOf(d); })();
  const next = step ? shift(date, step) : (() => { const d = utc(date.slice(0, 7) + '-01'); d.setUTCMonth(d.getUTCMonth() + 1); return ymdOf(d); })();
  const title = view === 'day' ? fmt(date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
    : view === 'month' ? fmt(date, { month: 'long', year: 'numeric' })
      : `${fmt(from, { month: 'short', day: 'numeric' })} – ${fmt(to, { month: 'short', day: 'numeric', year: 'numeric' })}`;
  const count = days.reduce((n, d) => n + (byDay[d] || []).filter((b) => !b.cancelled && (view !== 'month' || d.slice(0, 7) === date.slice(0, 7))).length, 0);
  const tab = (v, l) => `<a class="${view === v ? 'on' : ''}" href="?v=${v}&d=${date}">${l}</a>`;
  const byState = {};
  nurses.forEach((n) => (byState[n.state] = byState[n.state] || []).push(n));
  const isOn = (id) => !shown || shown.has(id);
  const { layout, hourlySheet } = require('./views');
  return layout('Dispatch', `
<div class="dispatch">
<aside class="dleft">
  ${miniCal(date, view)}
  <div class="dnurses"><div class="dnh"><b>Nurses</b><span><a href="?v=${view}&d=${date}" class="small">All</a> · <a href="#" class="small" data-none>None</a></span></div>
  <input class="dnfilter" placeholder="Find a nurse…" aria-label="Find a nurse">
  <label class="dnrow"><input type="checkbox" value="0"${isOn(0) ? ' checked' : ''}><i class="sw none"></i>Needs nurse</label>
  ${Object.keys(byState).sort().map((st) => `<div class="dnst">${esc(STATE_NAMES[st] || st)}</div>${byState[st].map((n) => { const c = colorOf(n.id); return `<label class="dnrow" data-name="${esc(n.name.toLowerCase())}"><input type="checkbox" value="${n.id}"${isOn(n.id) ? ' checked' : ''}><i class="sw" style="background:${c[0]};border-color:${c[1]}"></i>${esc(n.name)}</label>`; }).join('')}`).join('')}
  </div>
</aside>
<section class="dmain">
  <div class="dbar">
    <a class="btn ghost small" href="?v=${view}&d=${today()}">Today</a>
    <a class="btn ghost small" href="?v=${view}&d=${prev}" aria-label="Previous">‹</a><a class="btn ghost small" href="?v=${view}&d=${next}" aria-label="Next">›</a>
    <h2>${esc(title)} <span class="count">${count} exam${count === 1 ? '' : 's'}</span></h2>
    <div class="calview">${tab('day', 'Day')}${tab('week', 'Week')}${tab('2w', '2 Weeks')}${tab('month', 'Month')}</div>
  </div>
  ${view === 'day' || view === 'week' ? timeGrid(days, byDay) : monthGrid(days, byDay, view === 'month' ? date.slice(0, 7) : '')}
</section>
<aside class="dright">
  <div class="djh"><b>Jobs</b><span class="count">${jobs.length}</span></div>
  <p class="muted small">Upcoming exams that still need a nurse</p>
  <input class="djsearch" placeholder="Job search…" aria-label="Search jobs">
  <div class="djobs">${jobs.map((b) => `<a class="djob" href="/bookings/${b.id}" data-s="${esc([b.law_firm, b.client_name, b.city, b.address, b.state].join(' ').toLowerCase())}">
    <span class="djdot">${esc((b.state || '?').slice(0, 2))}</span><span class="djt"><b>${esc(b.law_firm || 'No firm')}</b><span>${esc(b.address || '')}</span><em>${esc(b.client_name)}, ${esc(b.city || '')}, ${esc(fmt(b.dme_date, { month: 'numeric', day: 'numeric', year: '2-digit' }))}${b.dme_time ? ', ' + esc(prettyTime(b.dme_time)) : ''}</em></span></a>`).join('') || '<p class="muted">Every upcoming exam has a nurse.</p>'}</div>
</aside>
</div>
<div class="dsheet">${hourlySheet(date, rows.filter(show), away, view)}</div>
<script>(function(){
  var boxes=document.querySelectorAll('.dnrow input');
  function go(){var on=[].filter.call(boxes,function(b){return b.checked;}).map(function(b){return b.value;});
    var u=new URL(location.href); if(on.length===boxes.length)u.searchParams.delete('n'); else u.searchParams.set('n',on.join(',')||'none'); location.href=u.toString();}
  boxes.forEach(function(b){b.addEventListener('change',go);});
  var none=document.querySelector('[data-none]'); if(none)none.onclick=function(e){e.preventDefault();boxes.forEach(function(b){b.checked=false;});go();};
  var nf=document.querySelector('.dnfilter'); if(nf)nf.oninput=function(){var q=nf.value.toLowerCase();document.querySelectorAll('.dnrow[data-name]').forEach(function(r){r.style.display=r.dataset.name.indexOf(q)>=0?'':'none';});};
  var js=document.querySelector('.djsearch'); if(js)js.oninput=function(){var q=js.value.toLowerCase();document.querySelectorAll('.djob').forEach(function(r){r.style.display=r.dataset.s.indexOf(q)>=0?'':'none';});};
})();</script>`, { active: 'dispatch', wide: true });
}

module.exports = { dispatchPage, rangeFor, timeGrid };
