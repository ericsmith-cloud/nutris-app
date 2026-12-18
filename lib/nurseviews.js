// Pages nurses see when they sign in with their own account.
const { esc, prettyDate, prettyTime, digits, today, daysBetween, prettyStamp } = require('./util');

function nlayout(title, body, nurse, active = '') {
  const { layout } = require('./views');
  const banner = nurse && NEW.length ? `<div class="newmsg">${NEW.length === 1 ? 'New message from Nutris' : NEW.length + ' new messages from Nutris'}: ${NEW.map((x) => `<a href="/nurse/b/${x.booking_id}#notes">${esc(x.client_name || 'Exam')} · ${esc(prettyDate(x.dme_date))}</a>`).join(' ')}</div>` : '';
  const offerBar = nurse && OFFERS.length ? `<div class="newmsg offer">${OFFERS.length === 1 ? 'Nutris is asking if you can take an exam' : 'Nutris is asking if you can take ' + OFFERS.length + ' exams'}: <a href="/nurse/offers">See the details and answer</a></div>` : '';
  const nav = nurse ? `<header class="top"><a href="/nurse" class="brand"><img src="/logo.png" alt="Nutris" width="310" height="115"></a><nav>
<a href="/nurse" class="${active === 'up' ? 'on' : ''}">My exams</a><a href="/nurse/offers" class="${active === 'offers' ? 'on' : ''}">Job offers${OFFERS.length ? ` <span class="badge">${OFFERS.length}</span>` : ''}</a><a href="/nurse/history" class="${active === 'hist' ? 'on' : ''}">History</a><a href="/nurse/notes" class="${active === 'notes' ? 'on' : ''}">Messages${NEW.length ? ` <span class="badge">${NEW.length}</span>` : ''}</a><a href="/nurse/videos" class="${active === 'videos' ? 'on' : ''}">Videos</a><a href="/nurse/away" class="${active === 'away' ? 'on' : ''}">Time off</a>
<a href="/logout" class="out">Sign out</a></nav></header>` : '';
  return layout(title, nav + offerBar + banner + body, { nav: false, help: nurse ? 'nurse' : '' });
}

function flash(msg, bad) { return msg ? `<div class="flash${bad ? ' bad' : ''}">${esc(msg)}</div>` : ''; }

function loginPage(error, email = '') {
  return nlayout('Nurse sign in', `
<div class="login">
  <img src="/logo.png" alt="Nutris" width="310" height="115">
  <p class="muted">Nurse sign in</p>
  ${flash(error, true)}
  <form method="post" action="/nurse/login">
    <label>Email<input type="email" name="email" value="${esc(email)}" autocomplete="username" required autofocus></label>
    <label>Password<input type="password" name="password" autocomplete="current-password" required></label>
    <button class="btn">Sign in</button>
  </form>
  <p class="muted small">Forgot your password? Call the Nutris office at 1-833-WE-DO-DME’s for a new link.</p>
  <p class="small"><a href="/login">Office staff sign in</a></p>
</div>`);
}

function invitePage(nurse, error) {
  return nlayout('Set your password', `
<div class="login">
  <img src="/logo.png" alt="Nutris" width="310" height="115">
  <h1>Welcome, ${esc(nurse.name.split(' ')[0])}</h1>
  <p class="muted">Choose a password for your Nutris nurse account. You'll sign in with <strong>${esc(nurse.email)}</strong>.</p>
  ${flash(error, true)}
  <form method="post">
    <label>New password (at least 8 characters)<input type="password" name="password" minlength="8" autocomplete="new-password" required autofocus></label>
    <label>Type it again<input type="password" name="password2" minlength="8" autocomplete="new-password" required></label>
    <button class="btn">Save password</button>
  </form>
</div>`);
}

function linkExpired() {
  return nlayout('Link not valid', `<div class="login"><img src="/logo.png" alt="Nutris" width="310" height="115">
<h1>This link has expired</h1><p class="muted">Ask the Nutris office for a new one: 1-833-WE-DO-DME’s.</p><p><a href="/nurse/login">Go to sign in</a></p></div>`);
}

function mapLink(b) {
  const q = [b.address, b.city, [b.state, b.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  return q ? `https://maps.google.com/?q=${encodeURIComponent(q)}` : '';
}

function whenLabel(b) {
  const d = daysBetween(today(), b.dme_date);
  return d === 0 ? 'Today' : d === 1 ? 'Tomorrow' : d > 1 && d < 7 ? `In ${d} days` : '';
}

function examCard(b) {
  const when = whenLabel(b);
  const needsCall = !b.cancelled && !b.client_called && daysBetween(today(), b.dme_date) <= 2;
  return `<a class="ncard${b.cancelled ? ' cx' : ''}" href="/nurse/b/${b.id}">
  <div class="ndate"><strong>${esc(prettyDate(b.dme_date))}</strong><span>${esc(prettyTime(b.dme_time))}</span>${when ? `<em>${when}</em>` : ''}</div>
  <div class="nwho"><strong>${esc(b.client_name)}</strong>
    <span>${esc([b.city, b.state].filter(Boolean).join(', '))}${b.doctor ? ' · Dr. ' + esc(b.doctor) : ''}</span>
    <div>${b.cancelled ? '<span class="chip muted">Cancelled</span>' : ''}${needsCall ? '<span class="chip warn">Call your client</span>' : ''}${!b.cancelled && b.client_called ? '<span class="chip ok">Client called</span>' : ''}${b.language && !/^english/i.test(b.language) ? `<span class="chip lang">${esc(b.language)}</span>` : ''}</div>
  </div></a>`;
}

// Text alerts: the nurse turns them on herself (the box starts unticked), and can turn them off again here.
function textCard(nurse) {
  const { e164 } = require('./mailer');
  const phone = nurse.phone || '';
  if (nurse.sms_consent_at) return `<section class="card textcard on"><h2>Text alerts are on</h2>
<p>Nutris texts ${esc(phone)} when it asks if you can take an exam, and for assignments, changes and reminders. You can also reply STOP to any text.</p>
<form method="post" action="/nurse/texts"><input type="hidden" name="off" value="1"><button class="btn ghost small">Turn off texts</button></form></section>`;
  return `<section class="card textcard"><h2>Text alerts</h2>
<p>Get a text when Nutris asks if you can take an exam, and for assignments, changes and reminders. ${phone && e164(phone) ? `Texts go to the mobile number on your account: <strong>${esc(phone)}</strong>. Wrong number? Tell the office.` : 'There is no mobile number on your account yet. Ask the office to add it, then come back here.'}</p>
<form method="post" action="/nurse/texts"><label class="smsbox"><input type="checkbox" name="agree" value="1" required> <span>${esc(require('./legal').nurseSmsText)} See our <a href="/terms" target="_blank">Terms of Service</a> and <a href="/privacy" target="_blank">Privacy Policy</a>.</span></label>
<button class="btn small"${phone && e164(phone) ? '' : ' disabled'}>Turn on texts</button></form></section>`;
}

function homePage(nurse, upcoming, msg) {
  return nlayout('My exams', `
${flash(msg)}
<h1>Hi ${esc(nurse.name.split(' ')[0])} <span class="muted">${upcoming.filter((b) => !b.cancelled).length} upcoming</span></h1>
<section class="card nlist">${upcoming.length ? upcoming.map(examCard).join('') : '<p class="muted">No upcoming exams. New assignments will show up here.</p>'}</section>
${textCard(nurse)}`, nurse, 'up');
}

function historyPage(nurse, past) {
  const done = past.filter((b) => !b.cancelled).length;
  return nlayout('History', `
<h1>History <span class="muted">${done} exams completed</span></h1>
<section class="card sheetcard"><div data-grid class="sheetwrap">
<div class="sheetbar"><input type="search" data-search placeholder="Search client, city, doctor"><span class="muted small" data-count></span></div>
<div class="sheetscroll"><table class="sheet"><thead><tr><th>Exam date</th><th>Time</th><th>Client</th><th>Where</th><th>Doctor</th><th>Status</th></tr></thead><tbody>
${past.map((b) => `<tr data-href="/nurse/b/${b.id}" class="${b.cancelled ? 'is-cx' : ''}"><td data-v="${esc(b.dme_date)}" class="nowrap">${esc(prettyDate(b.dme_date))}</td>
<td data-v="${esc(b.dme_time || '')}" class="nowrap">${esc(prettyTime(b.dme_time))}</td><td class="strong">${esc(b.client_name)}</td>
<td>${esc([b.city, b.state].filter(Boolean).join(', '))}</td><td>${esc(b.doctor || '')}</td>
<td>${b.cancelled ? '<span class="chip muted">Cancelled</span>' : b.report_received ? '<span class="chip ok">Report in</span>' : '<span class="chip warn">Report needed</span>'}</td></tr>`).join('')}
</tbody></table></div></div></section>`, nurse, 'hist');
}

const KIND = { demand: 'Demand letter', response: 'Response letter', summary: 'My summary', audio: 'Audio recording', other: 'Other' };

function thread(notes) {
  return notes.length ? `<div class="thread">${notes.map((x) => `<div class="note ${x.author === 'nurse' ? 'mine' : 'theirs'}">
  <div class="nmeta">${x.author === 'nurse' ? 'You' : 'Nutris office'} · ${esc(prettyStamp(x.created_at))}</div>
  <div class="nbody">${esc(x.body).replace(/\n/g, '<br>')}</div></div>`).join('')}</div>` : '';
}

function examPage(nurse, b, docs, msg, notes = []) {
  const map = mapLink(b);
  const past = b.dme_date < today();
  const hasSummary = docs.some((d) => d.kind === 'summary');
  const hasAudio = docs.some((d) => d.kind === 'audio');
  const line = (label, value) => (value ? `<div class="kv"><span>${label}</span><div>${value}</div></div>` : '');
  return nlayout(b.client_name, `
${flash(msg)}
<div class="head"><h1>${esc(b.client_name)}</h1><a href="${past ? '/nurse/history' : '/nurse'}" class="btn ghost small">Back</a></div>
${b.cancelled ? '<div class="flash bad">This exam was cancelled.</div>' : ''}
<section class="card">
  ${line('When', `<strong>${esc(prettyDate(b.dme_date))}${b.dme_time ? ' at ' + esc(prettyTime(b.dme_time)) : ''}</strong>`)}
  ${line('Where', `${esc([b.address, b.city, [b.state, b.zip].filter(Boolean).join(' ')].filter(Boolean).join(', '))}${map ? ` <a class="btn ghost small" href="${esc(map)}" target="_blank" rel="noopener">Directions</a>` : ''}`)}
  ${line('Doctor', esc(b.doctor || ''))}
  ${line('Client phone', b.client_phone ? `<a href="tel:${esc(digits(b.client_phone))}">${esc(b.client_phone)}</a>` : '')}
  ${line('Client email', b.client_email ? `<a href="mailto:${esc(b.client_email)}">${esc(b.client_email)}</a>` : '')}
  ${line('Language', b.language ? `<span class="chip lang">${esc(b.language)}</span>` : '')}
  ${line('Law firm', esc([b.law_firm, b.requested_by].filter(Boolean).join(' · ')))}
  ${line('Firm email', b.requested_email ? `<a href="mailto:${esc(b.requested_email)}">${esc(b.requested_email)}</a>` : '')}
  ${b.nurse_notes ? `<div class="instr"><strong>Instructions from the office</strong><p>${esc(b.nurse_notes).replace(/\n/g, '<br>')}</p></div>` : ''}
</section>
<section class="card" id="notes"><h2>Messages with Nutris</h2>
${thread(notes)}
<form method="post" action="/nurse/b/${b.id}/note" class="noteform">
  <textarea name="body" rows="3" maxlength="4000" required placeholder="Anything the office should know: doctor late, interpreter missing, client issues, what happened at the exam"></textarea>
  <button class="btn small">Send to Nutris</button>
</form></section>
${b.cancelled ? '' : `<section class="card"><h2>Prep call</h2>
${b.client_called ? `<p><span class="chip ok">Done</span> You marked the client as called${b.client_called_at ? ' on ' + esc(prettyDate(b.client_called_at.slice(0, 10))) : ''}.</p>`
    : `<p class="muted">Call the client 1 to 2 days before the exam to prepare them and set a meeting spot.</p>
<form method="post" action="/nurse/b/${b.id}/called"><button class="btn">I called the client</button></form>`}</section>`}
<section class="card"><h2>Documents</h2>
${docs.length ? docs.map((d) => `<div class="doc"><span class="pill">${esc(KIND[d.kind] || 'Other')}</span> <a href="/nurse/docs/${d.id}">${esc(d.filename)}</a></div>`).join('') : '<p class="muted">No documents yet.</p>'}
${b.cancelled ? '' : `<h2 style="margin-top:16px">After the exam</h2>
<p>${hasSummary ? '<span class="chip ok">Summary uploaded</span>' : '<span class="chip warn">Summary needed</span>'} ${hasAudio ? '<span class="chip ok">Audio uploaded</span>' : '<span class="chip warn">Audio needed</span>'}</p>
<form method="post" action="/nurse/b/${b.id}/upload" enctype="multipart/form-data" class="upload">
  <select name="kind"><option value="summary">My summary</option><option value="audio">Audio recording</option><option value="other">Other</option></select>
  <input type="file" name="file" required>
  <button class="btn small">Upload</button>
</form><p class="muted small">Up to 150 MB per file. Audio: MP3, M4A or WAV. Summary: PDF or Word.</p>`}
</section>`, nurse, past ? 'hist' : 'up');
}

function awayPage(nurse, list, msg) {
  return nlayout('Time off', `
${flash(msg)}
<h1>Time off</h1>
<p class="muted">Tell the office when you can't take exams. You won't be offered work on those dates.</p>
<section class="card">
${list.length ? list.map((o) => `<div class="doc"><strong>${esc(prettyDate(o.start_date))}</strong> to <strong>${esc(prettyDate(o.end_date))}</strong>${o.note ? ' · ' + esc(o.note) : ''}
 <form method="post" style="display:inline"><input type="hidden" name="delete" value="${o.id}"><button class="linkbtn">Remove</button></form></div>`).join('') : '<p class="muted">Nothing scheduled.</p>'}
<form method="post" class="upload">
  <label>From<input type="date" name="start_date" required></label><label>To<input type="date" name="end_date" required></label>
  <label style="flex:1 1 200px">Note (optional)<input name="note" placeholder="Vacation"></label><button class="btn small">Add</button>
</form></section>`, nurse, 'away');
}

function notesPage(nurse, rows, msg) {
  return nlayout('Notes', `
${flash(msg)}
<h1>Notes</h1>
<p class="muted">Your messages with the office, newest first. To write a new message, open the exam and use "Messages with Nutris".</p>
<section class="card">${rows.length ? rows.map((x) => `<a class="nrow" href="/nurse/b/${x.booking_id}#notes">
  <div class="nmeta"><strong>${esc(x.client_name)}</strong> · exam ${esc(prettyDate(x.dme_date))} · ${x.author === 'nurse' ? 'You' : '<span class="from-office">Nutris office</span>'} · ${esc(prettyStamp(x.created_at))}</div>
  <div class="nbody">${esc(x.body.length > 220 ? x.body.slice(0, 220) + '…' : x.body)}</div></a>`).join('') : '<p class="muted">No messages yet.</p>'}</section>`, nurse, 'notes');
}

function setPasswordPage(nurse, error = '') {
  return nlayout('Choose your password', `<div class="login"><img src="/logo.png" alt="Nutris" width="310" height="115">
<h1>Welcome, ${esc(String(nurse.name).split(' ')[0])}</h1>
<p class="muted">Choose your own password to finish setting up your Nutris app. You'll use it from now on.</p>
${error ? `<div class="flash bad">${esc(error)}</div>` : ''}
<form method="post" action="/nurse/password">
  <label>New password (at least 8 characters)<input type="password" name="password" minlength="8" autocomplete="new-password" required autofocus></label>
  <label>Type it again<input type="password" name="password2" minlength="8" autocomplete="new-password" required></label>
  <button class="btn">Save password</button>
</form></div>`, null);
}

function videosPage(nurse, videos) {
  return nlayout('Videos', `<h1>Videos <span class="muted">from the Nutris office</span></h1>${require('./views').videoGrid(videos, '/nurse/videos/file/')}`, nurse, 'videos');
}

// ---- Job offers: "can you take this exam?" ----
let OFFERS = [];
function setOffers(list) { OFFERS = list || []; }
const factTable = (facts) => `<table class="ofacts">${facts.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>`;
const offerButtons = (action) => `<form method="post" action="${action}" class="oform"><input type="hidden" name="a" value="yes"><button class="btn big yes">Yes, I can take it</button></form>
<form method="post" action="${action}" class="oform"><input type="hidden" name="a" value="no"><input name="reason" maxlength="300" placeholder="Reason (optional)"><button class="btn ghost big">No, I can't</button></form>`;

// Signed-in nurse: every open offer.
function offersPage(nurse, offers, msg) {
  return nlayout('Job offers', `
${flash(msg)}
<h1>Job offers <span class="muted">${offers.length} open</span></h1>
${offers.length ? offers.map((o) => `<section class="card ocard"><h2>Can you take this exam?</h2>${factTable(o.facts)}${o.note ? `<p class="onote"><strong>Note from the office:</strong> ${esc(o.note)}</p>` : ''}
<div class="obtns">${offerButtons('/nurse/offers/' + o.id)}</div><p class="muted small">The first nurse to say yes gets the job. The client's details appear once it is yours.</p></section>`).join('') : '<section class="card"><p class="muted">No open offers right now. When the office asks if you can take an exam, it shows here and you get an email.</p></section>'}`, nurse, 'offers');
}

// From the link in the email or text: no sign-in needed, the link is the key.
function offerPage(offer, b, nurse, r, facts = []) {
  const first = nurse ? esc(String(nurse.name).split(' ')[0]) : '';
  const body = r.state === 'open' ? `<h1>Can you take this exam${first ? ', ' + first : ''}?</h1>
<section class="card ocard">${factTable(facts)}${offer.note ? `<p class="onote"><strong>Note from the office:</strong> ${esc(offer.note)}</p>` : ''}
<div class="obtns">${offerButtons('/o/' + offer.token)}</div><p class="muted small">The first nurse to say yes gets the job. The client's details and documents appear in your Nutris account once it is yours.</p></section>`
    : r.state === 'yours' ? `<h1>It's yours${first ? ', ' + first : ''}. Thank you!</h1><section class="card ocard">${factTable(facts)}<p>You are now assigned to this exam. The client's details and documents are in your Nutris account.</p><p><a class="btn" href="/nurse/login">Open my Nutris account</a></p></section>`
    : r.state === 'declined' ? `<h1>Thanks for letting us know</h1><section class="card"><p>We have noted that you can't take this one. Nothing else is needed.</p></section>`
    : r.state === 'closed' ? `<h1>This one is already covered</h1><section class="card"><p>Thank you for answering. This exam no longer needs a nurse, so there is nothing you need to do.</p></section>`
    : `<h1>This link is no longer active</h1><section class="card"><p>If you think that is a mistake, call the Nutris office.</p></section>`;
  return nlayout('Job offer', `<div class="opage">${body}</div>`, null);
}

let NEW = [];
function setNew(list) { NEW = list || []; }
module.exports = { setNew, setOffers, offersPage, offerPage, videosPage, setPasswordPage, notesPage, awayPage, loginPage, invitePage, linkExpired, homePage, historyPage, examPage };
