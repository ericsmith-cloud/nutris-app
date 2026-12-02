// HTML pages. Plain server-rendered HTML, works on phones and desktops.
const { STATES, DOC_STATUSES, MISSING, esc, prettyDate, prettyTime, digits, daysBetween, today } = require('./util');

function layout(title, body, { nav = true, active = '' } = {}) {
  const link = (href, label, key) => `<a href="${href}" class="${active === key ? 'on' : ''}">${label}</a>`;
  return `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · Nutris</title>
<link rel="stylesheet" href="/style.css"><link rel="icon" href="/logo.png">
</head><body>
${nav ? `<header class="top"><a href="/" class="brand"><img src="/logo.png" alt="Nutris" width="310" height="115"></a><nav>
${link('/', 'Today', 'today')}${link('/bookings', 'Bookings', 'bookings')}${link('/nurses', 'Nurses', 'nurses')}
<a href="/bookings/new" class="btn small">+ Booking</a><a href="/logout" class="out">Sign out</a></nav></header>` : ''}
<main>${body}</main>
<footer class="foot">Nutris Legal Nurse Consultants · The Premier DME Authority since 2010 · <a href="tel:6613628333">661-362-8333</a> · <a href="mailto:WeDoDMEs@nutrisconsulting.com">WeDoDMEs@nutrisconsulting.com</a></footer>
</body></html>`;
}

function flash(msg) {
  return msg ? `<div class="flash">${esc(msg)}</div>` : '';
}

function loginPage(error) {
  return layout('Sign in', `
<div class="login">
  <img src="/logo.png" alt="Nutris" width="310" height="115">
  <p class="muted">Certified Legal Nurse Consulting Group</p>
  <p class="muted">DME scheduling · team sign in</p>
  ${error ? `<div class="flash bad">${esc(error)}</div>` : ''}
  <form method="post" action="/login">
    <label>Password<input type="password" name="password" autofocus required></label>
    <button class="btn">Sign in</button>
  </form>
</div>`, { nav: false });
}

function docPill(s) {
  const cls = s === 'Received' ? 'ok' : s === "Won't have it" ? 'muted' : s === "Don't have it yet" ? 'warn' : 'bad';
  return `<span class="pill ${cls}">${esc(s)}</span>`;
}

function bookingRow(b, extra = '') {
  return `<a class="row" href="/bookings/${b.id}">
  <div class="when"><strong>${esc(prettyDate(b.dme_date))}</strong><span>${esc(prettyTime(b.dme_time))}</span></div>
  <div class="what"><strong>${esc(b.client_name)}</strong>
    <span>${esc(b.law_firm || '')}${b.city ? ' · ' + esc(b.city) : ''}, ${esc(b.state)}</span></div>
  <div class="who">${b.nurse_name ? `<span class="pill ok">${esc(b.nurse_name)}</span>` : '<span class="pill bad">No nurse</span>'}${extra}</div>
</a>`;
}

function section(title, rows, empty) {
  return `<section class="card"><h2>${title} <span class="count">${rows.length}</span></h2>
${rows.length ? rows.join('') : `<p class="muted">${empty}</p>`}</section>`;
}

function todayPage({ needNurse, prepCalls, missingDocs, upcoming }, msg) {
  const t = today();
  const prepRows = prepCalls.map((b) => {
    const d = daysBetween(t, b.dme_date);
    const label = d <= 0 ? 'Exam today' : d === 1 ? 'Exam tomorrow' : `Exam in ${d} days`;
    return bookingRow(b, ` <span class="pill ${d <= 1 ? 'bad' : 'warn'}">${label}: call client</span>`);
  });
  const docRows = missingDocs.map((b) => {
    const parts = [];
    if (MISSING.includes(b.demand_status)) parts.push('Demand');
    if (MISSING.includes(b.response_status)) parts.push('Response');
    return bookingRow(b, ` <span class="pill warn">Chase: ${parts.join(' + ')}</span>`);
  });
  return layout('Today', `
${flash(msg)}
<h1>Today <span class="muted">${esc(prettyDate(t))}</span></h1>
<div class="grid">
${section('Needs a nurse', needNurse.map((b) => bookingRow(b)), 'Every upcoming booking has a nurse.')}
${section('Prep calls due', prepRows, 'No client calls due in the next 2 days.')}
${section('Missing documents', docRows, 'No documents to chase.')}
${section('Next 7 days', upcoming.map((b) => bookingRow(b)), 'Nothing booked this week.')}
</div>`, { active: 'today' });
}

function bookingsPage(rows, show) {
  const tab = (key, label) => `<a href="/bookings?show=${key}" class="${show === key ? 'on' : ''}">${label}</a>`;
  return layout('Bookings', `
<div class="head"><h1>Bookings</h1><div><a class="btn ghost small" href="/export/bookings.csv">Download CSV</a> <a class="btn small" href="/bookings/new">+ New booking</a></div></div>
<div class="tabs">${tab('upcoming', 'Upcoming')}${tab('past', 'Past')}${tab('all', 'All')}</div>
<section class="card">${rows.length ? rows.map((b) => bookingRow(b, b.cancelled ? ' <span class="pill muted">Cancelled</span>' : '')).join('') : '<p class="muted">No bookings here yet.</p>'}</section>`, { active: 'bookings' });
}

function opt(value, current, label = value) {
  return `<option value="${esc(value)}"${String(value) === String(current ?? '') ? ' selected' : ''}>${esc(label)}</option>`;
}

function bookingForm(b = {}) {
  const docSel = (name) => `<select name="${name}">${DOC_STATUSES.map((s) => opt(s, b[name] || "Don't have it")).join('')}</select>`;
  return `
<div class="form">
  <fieldset><legend>Exam</legend>
    <label>DME date *<input type="date" name="dme_date" value="${esc(b.dme_date)}" required></label>
    <label>DME time<input type="time" name="dme_time" value="${esc(b.dme_time)}"></label>
    <label>Doctor<input name="doctor" value="${esc(b.doctor)}"></label>
    <label class="wide">Location address<input name="address" value="${esc(b.address)}"></label>
    <label>City<input name="city" value="${esc(b.city)}"></label>
    <label>State *<select name="state" required>${opt('', b.state, 'Choose')}${STATES.map((s) => opt(s, b.state)).join('')}</select></label>
  </fieldset>
  <fieldset><legend>Client</legend>
    <label>Client name *<input name="client_name" value="${esc(b.client_name)}" required></label>
    <label>Client phone<input type="tel" name="client_phone" value="${esc(b.client_phone)}"></label>
  </fieldset>
  <fieldset><legend>Law firm</legend>
    <label>Law firm<input name="law_firm" value="${esc(b.law_firm)}"></label>
    <label>Requested by<input name="requested_by" value="${esc(b.requested_by)}" placeholder="Attorney or paralegal"></label>
  </fieldset>
  <fieldset><legend>Documents</legend>
    <label>Demand letter${docSel('demand_status')}</label>
    <label>Response letter${docSel('response_status')}</label>
  </fieldset>
  <fieldset><legend>Status</legend>
    <label class="check"><input type="checkbox" name="client_called" value="1"${b.client_called ? ' checked' : ''}> Nurse called client</label>
    <label class="check"><input type="checkbox" name="summary_sent" value="1"${b.summary_sent ? ' checked' : ''}> Summary sent</label>
    <label class="check"><input type="checkbox" name="cancelled" value="1"${b.cancelled ? ' checked' : ''}> Cancelled</label>
    <label class="wide">Notes<textarea name="notes" rows="3">${esc(b.notes)}</textarea></label>
  </fieldset>
</div>`;
}

function newBookingPage() {
  return layout('New booking', `
<h1>New booking</h1>
<form method="post" action="/bookings" class="card">${bookingForm()}<button class="btn">Save booking</button></form>`, { active: 'bookings' });
}

function textMessage(b, nurse) {
  const first = (nurse.name || '').split(' ')[0];
  return `Hi ${first}, Nutris has a DME on ${prettyDate(b.dme_date)}${b.dme_time ? ' at ' + prettyTime(b.dme_time) : ''} in ${b.city ? b.city + ', ' : ''}${b.state}. Are you available? Reply YES or NO.`;
}

function bookingPage(b, nurse, candidates, msg) {
  const assigned = nurse ? `
<div class="assigned">
  <div><span class="muted">Assigned nurse</span><strong>${esc(nurse.name)}</strong>
  ${nurse.phone ? `<a href="tel:${esc(digits(nurse.phone))}">${esc(nurse.phone)}</a>` : ''}</div>
  <form method="post" action="/bookings/${b.id}/unassign"><button class="btn ghost small">Remove</button></form>
</div>` : '';

  const list = candidates.map((n, i) => {
    const under = n.weekly_promise > 0 && n.week_count < n.weekly_promise;
    const sms = n.phone ? `sms:${digits(n.phone)}?&body=${encodeURIComponent(textMessage(b, n))}` : '';
    return `<div class="cand${n.id === b.nurse_id ? ' picked' : ''}">
  <div class="rank">${i + 1}</div>
  <div class="info"><strong>${esc(n.name)}</strong>
    <span>Priority ${esc(n.priority)}${n.city ? ' · ' + esc(n.city) : ''} · ${n.week_count} this week${n.weekly_promise ? ` of ${n.weekly_promise} promised` : ''}</span>
    ${under ? '<span class="pill warn">Owed appointments</span>' : ''}</div>
  <div class="acts">
    ${sms ? `<a class="btn ghost small" href="${esc(sms)}">Text</a>` : ''}
    ${n.phone ? `<a class="btn ghost small" href="tel:${esc(digits(n.phone))}">Call</a>` : ''}
    <form method="post" action="/bookings/${b.id}/assign"><input type="hidden" name="nurse_id" value="${n.id}"><button class="btn small">Assign</button></form>
  </div></div>`;
  }).join('');

  return layout(b.client_name, `
${flash(msg)}
<div class="head"><h1>${esc(b.client_name)} <span class="muted">${esc(prettyDate(b.dme_date))} ${esc(prettyTime(b.dme_time))}</span></h1>
<a href="/bookings" class="btn ghost small">Back</a></div>
<div class="summary">
  <span>${esc(b.law_firm || 'No firm')}${b.requested_by ? ' · ' + esc(b.requested_by) : ''}</span>
  <span>${esc([b.address, b.city, b.state].filter(Boolean).join(', '))}</span>
  ${b.client_phone ? `<a href="tel:${esc(digits(b.client_phone))}">${esc(b.client_phone)}</a>` : ''}
  <span>Demand ${docPill(b.demand_status)} Response ${docPill(b.response_status)}</span>
</div>
<section class="card"><h2>Nurse</h2>${assigned}
<p class="muted">${esc(b.state)} nurses in dispatch order: anyone owed appointments this week first, then by priority.</p>
${list || `<p class="muted">No active nurses in ${esc(b.state)} yet. <a href="/nurses/new">Add one</a>.</p>`}
</section>
<form method="post" action="/bookings/${b.id}" class="card"><h2>Details</h2>${bookingForm(b)}<button class="btn">Save changes</button></form>`, { active: 'bookings' });
}

function nursesPage(nurses) {
  const byState = {};
  nurses.forEach((n) => (byState[n.state] = byState[n.state] || []).push(n));
  const blocks = Object.keys(byState).sort().map((st) => `
<section class="card"><h2>${esc(st)} <span class="count">${byState[st].length}</span></h2>
${byState[st].map((n) => `<a class="row" href="/nurses/${n.id}">
  <div class="when"><strong>#${esc(n.priority)}</strong><span>priority</span></div>
  <div class="what"><strong>${esc(n.name)}</strong><span>${esc(n.city || '')}${n.phone ? ' · ' + esc(n.phone) : ''}</span></div>
  <div class="who">${n.weekly_promise ? `<span class="pill">${n.weekly_promise}/week promised</span>` : ''}${n.active ? '' : ' <span class="pill muted">Inactive</span>'}</div>
</a>`).join('')}</section>`).join('');
  return layout('Nurses', `
<div class="head"><h1>Nurses</h1><a class="btn small" href="/nurses/new">+ Add nurse</a></div>
${blocks || '<section class="card"><p class="muted">No nurses yet. Add your first one.</p></section>'}`, { active: 'nurses' });
}

function nurseForm(n = {}) {
  return `<div class="form"><fieldset>
  <label>Name *<input name="name" value="${esc(n.name)}" required></label>
  <label>Phone<input type="tel" name="phone" value="${esc(n.phone)}"></label>
  <label>State *<select name="state" required>${opt('', n.state, 'Choose')}${STATES.map((s) => opt(s, n.state)).join('')}</select></label>
  <label>Home city<input name="city" value="${esc(n.city)}"></label>
  <label>Priority (1 = asked first)<input type="number" min="1" name="priority" value="${esc(n.priority ?? '')}"></label>
  <label>Promised appointments / week<input type="number" min="0" name="weekly_promise" value="${esc(n.weekly_promise ?? 0)}"></label>
  <label>Max travel (miles)<input type="number" min="0" name="radius_miles" value="${esc(n.radius_miles ?? '')}"></label>
  <label class="check"><input type="checkbox" name="active" value="1"${n.active === 0 ? '' : ' checked'}> Active</label>
  <label class="wide">Notes<textarea name="notes" rows="3">${esc(n.notes)}</textarea></label>
</fieldset></div>`;
}

function nurseEditPage(n, msg) {
  const isNew = !n.id;
  return layout(isNew ? 'Add nurse' : n.name, `
${flash(msg)}
<div class="head"><h1>${isNew ? 'Add nurse' : esc(n.name)}</h1><a href="/nurses" class="btn ghost small">Back</a></div>
<form method="post" action="${isNew ? '/nurses' : '/nurses/' + n.id}" class="card">${nurseForm(n)}<button class="btn">${isNew ? 'Add nurse' : 'Save changes'}</button></form>`, { active: 'nurses' });
}

function notFound() {
  return layout('Not found', '<section class="card"><h1>Not found</h1><p><a href="/">Back to Today</a></p></section>');
}

module.exports = { layout, loginPage, todayPage, bookingsPage, newBookingPage, bookingPage, nursesPage, nurseEditPage, notFound };
