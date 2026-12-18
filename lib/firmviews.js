// Law firm accounts (portal), account sign-up pages for firms and nurses, and the office approval cards.
const { STATES, STATE_NAMES, esc, prettyDate, prettyTime, prettyStamp, today, digits } = require('./util');

const PHONE = '1-833-WE-DO-DME’s';
const flash = (msg, bad) => (msg ? `<div class="flash${bad ? ' bad' : ''}">${esc(msg)}</div>` : '');
const stateOptions = (cur = '') => `<option value="">Choose</option>${STATES.map((s) => `<option value="${s}"${s === cur ? ' selected' : ''}>${esc(STATE_NAMES[s])}</option>`).join('')}`;

let FIRM_NEW = [];
function setFirmNew(list) { FIRM_NEW = list || []; }
function flayout(title, body, user, active = '') {
  const { layout } = require('./views');
  const banner = user && FIRM_NEW.length ? `<div class="newmsg">${FIRM_NEW.length === 1 ? 'New message from Nutris' : FIRM_NEW.length + ' new messages from Nutris'}: ${FIRM_NEW.map((x) => `<a href="/firm/b/${x.booking_id}#messages">${esc(x.client_name || 'Exam')} · ${esc(prettyDate(x.dme_date))}</a>`).join(' ')}</div>` : '';
  const nav = user ? `<header class="top"><a href="/firm" class="brand"><img src="/logo.png" alt="Nutris" width="310" height="115"></a><nav>
<a href="/firm" class="${active === 'home' ? 'on' : ''}">My bookings</a><a href="/firm/videos" class="${active === 'videos' ? 'on' : ''}">Videos</a><a href="/firm/book" class="btn small">+ Book a nurse</a>
<a href="/logout" class="out">Sign out</a></nav></header>` : '';
  return layout(title, nav + banner + body, { nav: false, help: 'firm' });
}

// ---------- sign in / create account (shared look) ----------
function authShell(title, inner) {
  return flayout(title, `<div class="login wide-login"><a href="/"><img src="/logo.png" alt="Nutris" width="310" height="115"></a>${inner}
<p class="small"><a href="/">Back to the home page</a></p></div>`);
}

function firmLoginPage(error = '', email = '') {
  return authShell('Law firm sign in', `
  <p class="muted">Law firm sign in</p>
  ${flash(error, true)}
  <form method="post" action="/firm/login">
    <label>Email<input type="email" name="email" value="${esc(email)}" autocomplete="username" required autofocus></label>
    <label>Password<input type="password" name="password" autocomplete="current-password" required></label>
    <button class="btn">Sign in</button>
  </form>
  <p class="muted small">Your login comes from the Nutris office. No login yet, or forgot your password? Call ${PHONE}.</p>`);
}

function firmSignupPage(v = {}, error = '') {
  return authShell('Create a law firm account', `
  <h1>Create your account</h1>
  <p class="muted">Book nurses, track every exam, and send letters in one place.</p>
  ${flash(error, true)}
  <form method="post" action="/firm/signup">
    <label>Law firm *<input name="firm_name" value="${esc(v.firm_name)}" required autofocus></label>
    <label>Your name *<input name="name" value="${esc(v.name)}" autocomplete="name" required></label>
    <label>Work email *<input type="email" name="email" value="${esc(v.email)}" autocomplete="email" required></label>
    <label>Phone<input type="tel" name="phone" value="${esc(v.phone)}" autocomplete="tel"></label>
    <label>Password (at least 8 characters) *<input type="password" name="password" minlength="8" autocomplete="new-password" required></label>
    <label>Type it again *<input type="password" name="password2" minlength="8" autocomplete="new-password" required></label>
    <input name="website" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">
    <button class="btn">Create account</button>
  </form>
  <p class="small">Already have one? <a href="/firm/login">Sign in</a></p>`);
}

function nurseSignupPage(v = {}, error = '') {
  return authShell('Create a nurse account', `
  <h1>Nurse account</h1>
  <p class="muted">See your Nutris schedule, client details and directions, and send your summary and audio.</p>
  ${flash(error, true)}
  <form method="post" action="/nurse/signup">
    <label>Full name *<input name="name" value="${esc(v.name)}" autocomplete="name" required autofocus></label>
    <label>Email *<input type="email" name="email" value="${esc(v.email)}" autocomplete="email" required></label>
    <label>Mobile phone *<input type="tel" name="phone" value="${esc(v.phone)}" autocomplete="tel" required></label>
    <label>State you work in *<select name="state" required>${stateOptions(v.state)}</select></label>
    <label>Password (at least 8 characters) *<input type="password" name="password" minlength="8" autocomplete="new-password" required></label>
    <label>Type it again *<input type="password" name="password2" minlength="8" autocomplete="new-password" required></label>
    <label class="smsbox"><input type="checkbox" name="sms_consent" value="1"> <span>I agree to receive text messages from Nutris Legal Nurse Consultants about my assigned exams. Message frequency varies. Message and data rates may apply. Reply STOP to opt out, HELP for help. <a href="/terms" target="_blank">Terms</a> · <a href="/privacy" target="_blank">Privacy Policy</a></span></label>
    <input name="website" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">
    <button class="btn">Create account</button>
  </form>
  <p class="small">Already have one? <a href="/nurse/login">Sign in</a></p>`);
}

function firmPasswordPage(user, error = '') {
  return authShell('Choose your password', `
  <h1>Welcome, ${esc(String(user.name).split(' ')[0])}</h1>
  <p class="muted">Choose your own password to finish setting up your Nutris account. You'll use it from now on.</p>
  ${error ? `<div class="flash bad">${esc(error)}</div>` : ''}
  <form method="post" action="/firm/password">
    <label>New password (at least 8 characters)<input type="password" name="password" minlength="8" autocomplete="new-password" required autofocus></label>
    <label>Type it again<input type="password" name="password2" minlength="8" autocomplete="new-password" required></label>
    <button class="btn">Save password</button>
  </form>`);
}

// Public "add documents" page opened from the link in a reminder email. No sign-in: the long private link is the key.
// It shows only what the firm already knows (client, date) and accepts files; nothing can be viewed or downloaded here.
function addDocsPage(b, have, msg = '') {
  const { layout } = require('./views');
  const zone = (kind, label, hint) => `<label class="udrop${have[kind] ? ' has' : ''}" data-kind="${kind}"><input type="file" name="${kind}_file" hidden multiple accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.heic,.tif,.tiff,.txt">
    <strong>${label}</strong><span>${hint}</span><span class="udfiles">${have[kind] ? `<span class="udfile">✓ Already received${have[kind] > 1 ? ` (${have[kind]} files)` : ''}</span>` : ''}</span><span class="udstat" aria-live="polite"></span></label>`;
  return layout('Add documents', `<div class="uwrap"><a href="/" class="ulogo"><img src="/logo.png" alt="Nutris" width="310" height="115"></a>
<section class="card">
  <h1>Add documents</h1>
  <p class="ufor">For <strong>${esc(b.client_name)}</strong>'s exam on <strong>${esc(prettyDate(b.dme_date))}${b.dme_time ? ' at ' + esc(prettyTime(b.dme_time)) : ''}</strong>${b.law_firm ? ` · ${esc(b.law_firm)}` : ''}</p>
  ${msg ? `<div class="flash">${esc(msg)}</div>` : ''}
  <form method="post" enctype="multipart/form-data" class="uzones">
    ${zone('demand', 'Demand letter or exam notice', 'Drop the file here, or click to choose it')}
    ${zone('response', 'Response or objection letter', 'Drop the file here, or click to choose it')}
    ${zone('other', 'Anything else for this exam', 'Optional: other documents the nurse should have')}
    <noscript><button class="btn">Upload</button></noscript>
  </form>
  <p class="muted small">PDF, Word or photo, up to 15 MB each. Files go straight to the Nutris office and your nurse. Nothing else is needed after the green tick appears.</p>
</section>
<p class="muted small ucontact">Questions? Call ${PHONE} or email ${esc(require('./views').OFFICE_EMAIL)}. Thank you for choosing Nutris.</p></div>
<script>(function(){
  [].forEach.call(document.querySelectorAll('.udrop'),function(z){var inp=z.querySelector('input[type=file]'),stat=z.querySelector('.udstat'),list=z.querySelector('.udfiles');
    function send(files){files=[].slice.call(files);(function next(){if(!files.length)return;var f=files.shift();stat.className='udstat';stat.textContent='Uploading '+f.name+'…';
      var fd=new FormData();fd.append('kind',z.dataset.kind);fd.append('ajax','1');fd.append('file',f,f.name);
      fetch(location.pathname,{method:'POST',body:fd}).then(function(r){return r.json();}).then(function(j){
        if(j.ok){var d=document.createElement('div');d.className='udfile';d.textContent='✓ '+j.name+' received';list.appendChild(d);z.classList.add('has');stat.textContent='';}
        else{stat.className='udstat bad';stat.textContent=j.error||'That file could not be added.';}next();
      }).catch(function(){stat.className='udstat bad';stat.textContent='Upload failed. Check your connection and try again.';});})();}
    inp.addEventListener('change',function(){if(this.files.length){send(this.files);this.value='';}});
    z.addEventListener('dragover',function(e){e.preventDefault();z.classList.add('over');});z.addEventListener('dragleave',function(){z.classList.remove('over');});
    z.addEventListener('drop',function(e){e.preventDefault();z.classList.remove('over');send(e.dataTransfer.files);});});
})();</script>`, { nav: false, help: '' });
}
function addDocsGone() {
  const { layout } = require('./views');
  return layout('Link no longer active', `<div class="uwrap"><a href="/" class="ulogo"><img src="/logo.png" alt="Nutris" width="310" height="115"></a>
<section class="card"><h1>This link is no longer active</h1><p>The exam it belongs to has passed or was cancelled. To send us a document, email ${esc(require('./views').OFFICE_EMAIL)} or call ${PHONE}.</p></section></div>`, { nav: false, help: '' });
}

function signupDone(kind) {
  const firm = kind === 'firm';
  return authShell('Account created', `
  <h1>You're all set</h1>
  <p>${firm ? 'Your law firm account is created. The Nutris office will confirm it, usually the same business day. You can sign in and book a nurse right now. Your full booking history appears once your account is confirmed.'
    : 'Your nurse account is created. The Nutris office will confirm it and connect it to your schedule, usually the same business day. After that, sign in to see your exams.'}</p>
  <p><a class="btn" href="${firm ? '/firm/login' : '/nurse/login'}">Sign in</a></p>
  <p class="muted small">Questions? Call ${PHONE}.</p>`);
}

function nursePending() {
  return authShell('Waiting for approval', `
  <h1>Almost there</h1>
  <p>Your nurse account is waiting for the Nutris office to confirm it and connect it to your schedule. This usually happens the same business day.</p>
  <p class="muted small">Need it sooner? Call ${PHONE}.</p>`);
}

// ---------- firm portal ----------
function statusFor(b) {
  if (b.cancelled) return ['Cancelled', 'muted'];
  if (b.dme_date >= today()) return b.nurse_id ? ['Nurse confirmed', 'ok'] : ['Request received', 'new'];
  if (b.report_received) return ['Report ready', 'ok'];
  return ['Exam done, report coming', 'info'];
}
const missingLetters = (b) => !b.cancelled && b.dme_date >= today() && ["Don't have it", "Don't have it yet"].some((x) => b.demand_status === x || b.response_status === x);

function firmRow(b) {
  const st = statusFor(b);
  return `<a class="frow${b.cancelled ? ' cx' : ''}" href="/firm/b/${b.id}">
  <div class="fwhen"><b>${esc(prettyDate(b.dme_date))}</b><span>${esc(prettyTime(b.dme_time))}</span></div>
  <div class="fmain"><b>${esc(b.client_name)}</b><span>${esc([b.city, b.state].filter(Boolean).join(', '))}${b.doctor ? ' · ' + esc(b.doctor) : ''}</span></div>
  <div class="fside"><span class="chip ${st[1]}">${st[0]}</span>${missingLetters(b) ? '<span class="chip warn">Letters needed</span>' : ''}</div></a>`;
}

function firmHome(user, firm, upcoming, past, msg) {
  const pending = user.status !== 'active';
  return flayout('My bookings', `
${flash(msg)}
<div class="head"><h1>${esc(firm ? firm.name : user.firm_name || 'My bookings')}</h1><a class="btn" href="/firm/book">+ Book a nurse</a></div>
${pending ? `<div class="flash">Your account is waiting for the Nutris office to confirm it. You can book now; your firm's full history appears once it's confirmed.</div>` : ''}
<section class="card"><h2>Upcoming <span class="count">${upcoming.filter((b) => !b.cancelled).length}</span></h2>
<div class="flist">${upcoming.length ? upcoming.map(firmRow).join('') : '<p class="muted">No upcoming exams. <a href="/firm/book">Book a nurse</a></p>'}</div></section>
<section class="card"><h2>Past exams <span class="count">${past.length}</span></h2>
<div class="flist">${past.length ? past.map(firmRow).join('') : '<p class="muted">Past exams will show here.</p>'}</div></section>`, user, 'home');
}

function firmBookPage(user, firm, v = {}, error = '') {
  const fileAsk = (key, label) => `<label>${label}<input type="file" name="${key}_file" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.heic,.tif,.tiff"></label>`;
  return flayout('Book a nurse', `
<div class="head"><h1>Book a nurse</h1><a href="/firm" class="btn ghost small">Back</a></div>
${flash(error, true)}
<form method="post" action="/firm/book" enctype="multipart/form-data" class="card"><div class="form">
<fieldset><legend>Client</legend>
  <label>Client first name *<input name="client_first" value="${esc(require('./views').nameParts(v)[0])}" required autocomplete="off"></label>
  <label>Client last name *<input name="client_last" value="${esc(require('./views').nameParts(v)[1])}" required autocomplete="off"></label>
  <label>Client phone (required later)<input type="tel" name="client_phone" value="${esc(v.client_phone)}" autocomplete="off"></label>
  <label>Client email<input type="email" name="client_email" value="${esc(v.client_email)}"></label>
  <label>Client's preferred language<select name="language"><option value="">English</option><option value="Spanish"${v.language === 'Spanish' ? ' selected' : ''}>Spanish</option><option value="American Sign Language"${v.language === 'American Sign Language' ? ' selected' : ''}>American Sign Language</option><option value="Arabic"${v.language === 'Arabic' ? ' selected' : ''}>Arabic</option><option value="Armenian"${v.language === 'Armenian' ? ' selected' : ''}>Armenian</option><option value="Cantonese"${v.language === 'Cantonese' ? ' selected' : ''}>Cantonese</option><option value="Farsi"${v.language === 'Farsi' ? ' selected' : ''}>Farsi</option><option value="Hindi"${v.language === 'Hindi' ? ' selected' : ''}>Hindi</option><option value="Japanese"${v.language === 'Japanese' ? ' selected' : ''}>Japanese</option><option value="Korean"${v.language === 'Korean' ? ' selected' : ''}>Korean</option><option value="Mandarin"${v.language === 'Mandarin' ? ' selected' : ''}>Mandarin</option><option value="Portuguese"${v.language === 'Portuguese' ? ' selected' : ''}>Portuguese</option><option value="Punjabi"${v.language === 'Punjabi' ? ' selected' : ''}>Punjabi</option><option value="Russian"${v.language === 'Russian' ? ' selected' : ''}>Russian</option><option value="Tagalog"${v.language === 'Tagalog' ? ' selected' : ''}>Tagalog</option><option value="Vietnamese"${v.language === 'Vietnamese' ? ' selected' : ''}>Vietnamese</option><option value="Other"${v.language === 'Other' ? ' selected' : ''}>Other (tell us in the notes)</option></select></label>
</fieldset>
<fieldset><legend>Exam</legend>
  <label>Exam date *<input type="date" name="dme_date" value="${esc(v.dme_date)}" min="${today()}" required></label>
  <label>Exam time *<input type="time" name="dme_time" value="${esc(v.dme_time)}" required></label>
  <label>Street address *<input name="address" value="${esc(v.address)}" required></label>
  <label>City *<input name="city" value="${esc(v.city)}" required></label>
  <label>State *<select name="state" required>${stateOptions(v.state)}</select></label>
  <label>ZIP code *<input name="zip" value="${esc(v.zip)}" required inputmode="numeric" maxlength="10" autocomplete="postal-code"></label>
  <label>Doctor<input name="doctor" value="${esc(v.doctor)}"></label>
</fieldset>
<fieldset><legend>Letters (optional now)</legend>
  ${fileAsk('demand', 'Demand letter / exam notice')}
  ${fileAsk('response', 'Response / objection letter')}
  <input type="hidden" name="demand_status" value="Don't have it yet"><input type="hidden" name="response_status" value="Don't have it yet">
  <label>Notes<textarea name="notes" rows="3">${esc(v.notes)}</textarea></label>
</fieldset>
<fieldset><legend>Text updates (optional)</legend>
  <label>Your mobile<input type="tel" name="requested_phone" value="${esc(v.requested_phone || user.phone || '')}"></label>
  <label class="smsbox"><input type="checkbox" name="sms_consent" value="1"> <span>${esc(require('./legal').smsConsentText)} <a href="/terms" target="_blank">Terms</a> · <a href="/privacy" target="_blank">Privacy Policy</a></span></label>
</fieldset></div>
<p class="muted small">Booking as ${esc(user.name)} · ${esc(user.email)} · ${esc(firm ? firm.name : user.firm_name)}</p>
<button class="btn">Request a nurse</button></form>`, user, 'home');
}

function firmBookingPage(user, b, docs, msg, msgs = []) {
  const st = statusFor(b);
  const KIND = { demand: 'Demand letter', response: 'Response letter', summary: 'Nurse summary', audio: 'Audio recording', other: 'Other' };
  const line = (label, value) => (value ? `<div class="kv"><span>${label}</span><div>${value}</div></div>` : '');
  const letter = (k, label, status) => `<div class="kv"><span>${label}</span><div>${["Don't have it", "Don't have it yet"].includes(status) ? '<span class="chip warn">Not received yet</span>' : `<span class="chip ok">${esc(status || 'Received')}</span>`}</div></div>`;
  return flayout(b.client_name, `
${flash(msg)}
<div class="head"><h1>${esc(b.client_name)}</h1><a href="/firm" class="btn ghost small">Back</a></div>
<section class="card">
  ${line('Status', `<span class="chip ${st[1]}">${st[0]}</span>`)}
  ${line('When', `<strong>${esc(prettyDate(b.dme_date))}${b.dme_time ? ' at ' + esc(prettyTime(b.dme_time)) : ''}</strong>`)}
  ${line('Where', esc([b.address, b.city, [b.state, b.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')))}
  ${line('Doctor', esc(b.doctor || ''))}
  ${line('Nurse', b.nurse_id && !b.cancelled ? esc(String(b.nurse_name || '').split(' ')[0]) + ' (Nutris nurse)' : '')}
  ${line('Requested by', esc([b.requested_by, b.requested_email].filter(Boolean).join(' · ')))}
</section>
<section class="card"><h2>Letters and files</h2>
  ${letter('demand', 'Demand letter', b.demand_status)}${letter('response', 'Response letter', b.response_status)}
  ${docs.length ? `<ul class="doclist">${docs.map((d) => `<li><a href="/firm/docs/${d.id}">${esc(d.filename)}</a> <span class="muted small">${esc(KIND[d.kind] || d.kind)} · ${esc(prettyStamp(d.uploaded_at))}</span></li>`).join('')}</ul>` : ''}
  ${b.cancelled || b.dme_date < today() ? '' : `<form method="post" action="/firm/b/${b.id}/upload" enctype="multipart/form-data" class="uprow">
    <select name="kind"><option value="demand">Demand letter</option><option value="response">Response letter</option><option value="other">Other</option></select>
    <input type="file" name="file" required accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.heic,.tif,.tiff"><button class="btn small">Upload</button></form>`}
</section>
<section class="card" id="messages"><h2>Messages with Nutris</h2>
${msgs.length ? `<div class="thread">${msgs.map((x) => `<div class="note ${x.author === 'firm' ? 'mine' : 'theirs'}"><div class="nmeta">${x.author === 'firm' ? 'Your office' : 'Nutris'} · ${esc(prettyStamp(x.created_at))}</div><div class="nbody">${esc(x.body).replace(/\n/g, '<br>')}</div></div>`).join('')}</div>` : '<p class="muted">No messages yet. Write to the Nutris office here about this exam.</p>'}
<form method="post" action="/firm/b/${b.id}/message" class="noteform"><textarea name="body" rows="2" maxlength="4000" required placeholder="Message the Nutris office about this exam"></textarea><button class="btn small">Send message</button></form>
</section>
<p class="muted small">Need to change or cancel this exam? Call ${PHONE} or email ${esc(require('./views').OFFICE_EMAIL)}.</p>`, user, 'home');
}

// ---------- office: approve accounts ----------
function accountsCard(firmUsers, firms, nurseSignups, nurses) {
  if (!firmUsers.length && !nurseSignups.length) return '';
  return `<section class="card acctcard" id="accounts"><h2>New accounts to approve <span class="badge">${firmUsers.length + nurseSignups.length}</span></h2>
${firmUsers.map((u) => {
    const guess = firms.find((f) => f.name.toLowerCase() === String(u.firm_name || '').toLowerCase() || (f.email && f.email.toLowerCase() === u.email.toLowerCase()));
    return `<form method="post" action="/accounts/firm/${u.id}" class="acct">
  <div class="who"><span class="chip new">Law firm</span> <strong>${esc(u.name)}</strong> · ${esc(u.email)}${u.phone ? ' · ' + esc(u.phone) : ''}<br><span class="muted small">Typed firm: ${esc(u.firm_name || '—')} · signed up ${esc(prettyStamp(u.created_at))}</span></div>
  <select name="firm_id"><option value="new"${guess ? '' : ' selected'}>New firm: ${esc(u.firm_name || u.name)}</option>${firms.map((f) => `<option value="${f.id}"${guess && guess.id === f.id ? ' selected' : ''}>${esc(f.name)}</option>`).join('')}</select>
  <button class="btn small" name="do" value="approve">Approve</button><button class="btn ghost small" name="do" value="decline">Decline</button></form>`;
  }).join('')}
${nurseSignups.map((s) => {
    const guess = nurses.find((n) => (n.email && n.email.toLowerCase() === s.email.toLowerCase()) || (n.name.toLowerCase() === s.name.toLowerCase()) || (n.state === s.state && n.name.toLowerCase().split(' ')[0] === s.name.toLowerCase().split(' ')[0]));
    const opts = nurses.filter((n) => !n.password_hash).map((n) => `<option value="${n.id}"${guess && guess.id === n.id ? ' selected' : ''}>${esc(n.name)} (${esc(n.state)})</option>`).join('');
    return `<form method="post" action="/accounts/nurse/${s.id}" class="acct">
  <div class="who"><span class="chip info">Nurse</span> <strong>${esc(s.name)}</strong> · ${esc(s.email)} · ${esc(s.phone || '')} · ${esc(s.state || '')}<br><span class="muted small">signed up ${esc(prettyStamp(s.created_at))}</span></div>
  <select name="nurse_id"><option value="new"${guess ? '' : ' selected'}>Add as a new nurse</option>${opts}</select>
  <button class="btn small" name="do" value="approve">Approve</button><button class="btn ghost small" name="do" value="decline">Decline</button></form>`;
  }).join('')}
<p class="muted small">Approving connects the account: a law firm then sees all of that firm's jobs; a nurse sees only exams assigned to her.</p></section>`;
}

function firmUsersCard(users, firms = [], temp = null, v = {}) {
  const add = `<section class="card" id="firmlogins"><h2>Add a law firm login</h2>
<p class="muted small">Nutris makes every account. They get a temporary password that works once and expires in 7 days, then they choose their own.</p>
${temp ? `<div class="flash">Login ready for <strong>${esc(temp.name)}</strong> (${esc(temp.email)}). Temporary password: <code class="temppw">${esc(temp.pw)}</code>${temp.emailed ? ' It was also emailed to them.' : ' It was not emailed, so pass it along yourself.'} This is the only time it is shown.</div>` : ''}
${v.error ? `<div class="flash bad">${esc(v.error)}</div>` : ''}
<form method="post" action="/firms/users" class="addlogin">
  <label>Law firm<select name="firm_id"><option value="new">New firm (type the name)</option>${firms.map((f) => `<option value="${f.id}"${String(v.firm_id) === String(f.id) ? ' selected' : ''}>${esc(f.name)}</option>`).join('')}</select></label>
  <label>New firm name<input name="firm_name" value="${esc(v.firm_name || '')}" placeholder="Only for a new firm"></label>
  <label>Person's name<input name="name" value="${esc(v.name || '')}" required></label>
  <label>Their email<input type="email" name="email" value="${esc(v.email || '')}" required></label>
  <label class="check"><input type="checkbox" name="email_it" value="1" checked> Email them the login</label>
  <button class="btn">Create login</button>
</form></section>`;
  if (!users.length) return add;
  return `${add}<section class="card"><h2>Law firm accounts <span class="count">${users.length}</span></h2>
<div class="sheetscroll"><table class="sheet"><thead><tr><th>Name</th><th>Email</th><th>Firm</th><th>Status</th><th>Last sign in</th><th></th></tr></thead><tbody>
${users.map((u) => `<tr><td class="strong">${esc(u.name)}</td><td>${esc(u.email)}</td><td>${esc(u.firm || u.firm_name || '')}</td>
<td><span class="chip ${u.status === 'active' ? 'ok' : u.status === 'pending' ? 'new' : 'muted'}">${u.status === 'active' ? 'Active' : u.status === 'pending' ? 'Waiting' : 'Off'}</span></td>
<td>${esc(u.last_login ? prettyStamp(u.last_login) : '—')}</td>
<td>${u.status === 'active' ? `<form method="post" action="/accounts/firm/${u.id}" class="rowbtns">${u.must_change ? '<span class="chip warn">Temp password</span> ' : ''}<button class="btn ghost small" name="do" value="temp" title="Makes a new temporary password and emails it to them">New temp password</button><button class="btn ghost small" name="do" value="off">Turn off</button></form>` : ''}</td></tr>`).join('')}
</tbody></table></div></section>`;
}

function outboxPage(rows, enabled) {
  const { layout } = require('./views');
  const label = { sent: ['Sent', 'ok'], queued: ['Sending', 'info'], held: ['Held (not set up yet)', 'warn'], failed: ['Failed', 'bad'] };
  return layout('Emails', `
<div class="head"><h1>Emails</h1><div><input type="search" class="obsearch" placeholder="Search by name, email or subject…" aria-label="Search emails"> <a href="/firms" class="btn ghost small">Back</a></div></div>
<div class="flash${enabled ? '' : ' bad'}">${enabled ? 'Email is on. Messages go out from the office inbox.' : 'Email is not set up yet, so nothing is sent. Messages are kept here as Held. Add the App Password on Render (SMTP_PASS) to turn sending on.'}</div>
<section class="card sheetcard"><div class="sheetscroll"><table class="sheet"><thead><tr><th>When</th><th>To</th><th>Subject</th><th>Status</th></tr></thead><tbody>
${rows.map((r) => `<tr><td class="nowrap">${esc(prettyStamp(r.created_at))}</td><td>${esc(r.to_email)}</td>
<td>${r.channel === 'text' ? '<span class="pill info">Text</span> ' : ''}<details style="display:inline"><summary>${esc(r.subject)}</summary><pre class="mailbody">${esc(r.body)}</pre></details></td>
<td><span class="chip ${(label[r.status] || ['', 'muted'])[1]}" title="${esc(r.error || '')}">${(label[r.status] || [r.status])[0]}</span>${r.status === 'failed' && r.error ? `<div class="mailerr">${esc(r.error)}</div>` : ''}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No emails yet.</td></tr>'}
</tbody></table></div></section>
<script>(function(){var q=document.querySelector('.obsearch');if(!q)return;q.addEventListener('input',function(){var v=q.value.trim().toLowerCase();[].forEach.call(document.querySelectorAll('table.sheet tbody tr'),function(r){r.style.display=!v||r.textContent.toLowerCase().indexOf(v)>=0?'':'none';});});})();</script>`, { active: 'firms' });
}

// ---------- emails ----------
function requestEmail(b, appUrl) {
  const first = String(b.requested_by || '').trim().split(/\s+/)[0] || 'there';
  const needLetters = ["Don't have it", "Don't have it yet"].some((x) => b.demand_status === x || b.response_status === x);
  return {
    subject: `We received your DME request: ${b.client_name}, ${prettyDate(b.dme_date)}`,
    text: `Hi ${first},

We received your request and will confirm your nurse shortly.

Client: ${b.client_name}
Exam: ${prettyDate(b.dme_date)}${b.dme_time ? ' at ' + prettyTime(b.dme_time) : ''}
Location: ${[b.address, b.city, [b.state, b.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ')}${b.doctor ? `\nDoctor: ${b.doctor}` : ''}
${needLetters ? (b.upload_token ? `\nWhen you have the demand and response letters, add them straight to this exam (no sign-in needed):\n${appUrl}/u/${b.upload_token}\n\nOr reply to this email with them attached.\n` : '\nPlease send the demand and response letters when you have them. You can reply to this email with them attached.\n') : ''}
Want a Nutris account? It lets you book future exams in seconds, track every exam, see your nurse, and upload letters. Reply to this email or call us and the office will set one up and send you your login.

Already have a login? Sign in here: ${appUrl}/firm/login

Questions? Call us at ${PHONE} or reply to this email.

Thank you for choosing Nutris
${PHONE} · The Premier DME Authority since 2010
`,
  };
}

function firmVideosPage(user, videos) {
  return flayout('Videos', `<h1>Videos <span class="muted">from Nutris</span></h1>${require('./views').videoGrid(videos, '/firm/videos/file/')}`, user, 'videos');
}

module.exports = {
  addDocsPage, addDocsGone,
  firmVideosPage,
  firmLoginPage, firmPasswordPage, firmSignupPage, nurseSignupPage, signupDone, nursePending,
  firmHome, firmBookPage, firmBookingPage, accountsCard, firmUsersCard, outboxPage, requestEmail,
};

// ---------- office: automatic messages ----------
function automationsPage(settings, rules, recent, emailOn, msg, { textOn = false, hook = '', gm = {}, gmRedirect = '', via = 'none', office = '' } = {}) {
  const gmailCard = gm.connected ? `<section class="card gmcard"><h2>Gmail <span class="chip ok">Connected as ${esc(gm.address)}</span></h2>
${gm.lastError ? `<div class="flash bad">${esc(gm.lastError)}</div>` : ''}
<p>Emails go out from ${esc(gm.address)} and show in its Sent folder. When someone replies to one of them, the reply is added to that conversation in Messages. The app can only send and read: it cannot delete, move, label or mark anything in the mailbox, and it only opens replies to emails it sent.</p>
<div class="xacts"><form method="post" action="/gmail/check"><button class="btn ghost small">Check for replies now</button></form><form method="post" action="/gmail/disconnect" onsubmit="return confirm('Disconnect Gmail? Emails will stop sending until it is connected again.')"><button class="btn ghost small">Disconnect</button></form></div>
<p class="muted small">Replies are checked every 2 minutes${gm.lastCheck ? `, last check ${esc(prettyStamp(gm.lastCheck.replace('T', ' ').slice(0, 19)))}` : ''}.</p></section>`
    : gm.configured ? `<section class="card gmcard"><h2>Gmail <span class="chip warn">Not connected</span></h2>
<p>Click the button, choose <strong>${esc(office)}</strong> on Google's screen, tick both boxes (send email, read email) and press Allow. That is all: no app password and no 2-Step Verification needed.</p>
<p><a class="btn" href="/gmail/connect">Connect Gmail</a></p>
<p class="muted small">If Google says the redirect address does not match, it must be exactly: <code>${esc(gmRedirect)}</code></p></section>`
    : `<section class="card gmcard"><h2>Gmail <span class="chip warn">Not set up yet</span></h2>
<p>This lets the app send from ${esc(office)} and read replies with a one-time Google sign-in, with no app password and no 2-Step Verification. The Google Workspace owner does this once, about ten minutes, in the same Google Cloud project used for the address search (Nutris App).</p>
<ol class="xsteps">
<li>Open <strong>console.cloud.google.com</strong>, pick the project <strong>Nutris App</strong>.</li>
<li><strong>APIs &amp; Services → Library</strong>: search <strong>Gmail API</strong> and click <strong>Enable</strong>.</li>
<li><strong>APIs &amp; Services → OAuth consent screen</strong>: choose <strong>Internal</strong>, app name <strong>Nutris App</strong>, the support email, and save.</li>
<li><strong>APIs &amp; Services → Credentials → Create credentials → OAuth client ID</strong>. Type: <strong>Web application</strong>. Name: Nutris App.</li>
<li>Under <strong>Authorized redirect URIs</strong> add exactly: <input class="xcopy" readonly value="${esc(gmRedirect)}" onclick="this.select()"></li>
<li>Click Create. Google shows a <strong>Client ID</strong> and a <strong>Client secret</strong>.</li>
<li>In Render → nutris-app → <strong>Environment</strong>, add <code>GOOGLE_CLIENT_ID</code> and <code>GOOGLE_CLIENT_SECRET</code> with those two values. Save. Never put them in an email or a chat.</li>
<li>When Render says Live, come back here and click <strong>Connect Gmail</strong>.</li>
</ol></section>`;
  const { layout } = require('./views');
  const sw = (name, on, label, sub) => `<label class="aswitch"><input type="checkbox" name="${name}" value="1"${on ? ' checked' : ''}><span class="aslider"></span><span><strong>${label}</strong>${sub ? `<em>${sub}</em>` : ''}</span></label>`;
  const status = !settings.on ? ['Off', 'muted', 'Nothing is sent automatically. Reminders still work with the buttons on each booking.']
    : settings.test ? ['Test mode', 'warn', `Every automatic message goes to the office inbox (${esc(require('./views').OFFICE_EMAIL)}) with a note saying who it was for. Nothing reaches firms, nurses or clients.`]
    : ['Live', 'ok', 'Automatic messages go to the real law firms, nurses and clients.'];
  const label = { sent: ['Sent', 'ok'], queued: ['Sending', 'info'], held: ['Saved, not sent yet', 'warn'], failed: ['Failed', 'bad'] };
  return layout('Automatic messages', `
${flash(msg)}
<div class="head"><h1>Automatic messages</h1><div><a class="btn small" href="/texts">Texts to send</a> <a class="btn ghost small" href="/emails">All emails &amp; texts</a></div></div>
${gmailCard}
<section class="card"><h2>Status <span class="chip ${status[1]}">${status[0]}</span></h2><p>${status[2]}</p>
<p class="connrow"><span class="chip ${emailOn ? 'ok' : 'bad'}">Email ${emailOn ? (via === 'gmail' ? 'connected through Gmail' : 'using the app password') : 'NOT connected: nothing can be sent'}</span> <a class="chip info" href="/texts">Texts: sent from the office phone</a></p>
<form method="post" action="/automations/test-email" class="testmail"><input type="email" name="to" placeholder="Send a test email to… (blank = the office inbox)"><button class="btn small">Send a test email</button> <span class="muted small">Shows right away whether sending works, and the exact reason if it does not.</span></form>
<form method="post" action="/automations" class="aform">
  ${sw('auto_on', settings.on, 'Automatic messages on', settings.on && settings.since ? `On since ${esc(prettyStamp(settings.since))}. Only jobs added after that get automatic messages.` : 'Master switch. When you turn it on, only jobs added from then on get automatic messages; older and imported jobs stay quiet.')}
  ${sw('auto_test', settings.test, 'Test mode', 'Send everything to the office inbox instead of the real person. Keep this on until you have checked a few.')}
  <h3>Rules</h3>
  ${rules.map((r) => `<div class="arule">${sw('rule_' + r.key, settings.rules[r.key], esc(r.label), esc(r.detail))}<a class="btn ghost small" href="/automations/preview?rule=${r.key}" target="_blank" rel="noopener">Preview</a></div>`).join('')}
  <p class="muted small">Each message goes out once per job, between 8 AM and 7 PM, by email. Texts are sent by the office from Texts to send. Cancelled exams are skipped.</p>
  <button class="btn">Save</button> <button class="btn ghost" name="run" value="1">Save and run timed rules now</button>
</form></section>
<section class="card sheetcard"><h2>Recent automatic messages <span class="count">${recent.length}</span></h2>
${recent.length ? `<div class="sheetscroll"><table class="sheet"><thead><tr><th>When</th><th>To</th><th>Message</th><th>Status</th></tr></thead><tbody>
${recent.map((r) => `<tr><td class="nowrap">${esc(prettyStamp(r.created_at))}</td><td>${esc({ firm: 'Law firm', nurse: 'Nurse', client: 'Client' }[r.recipient] || '')} · ${esc(r.to_email)}${r.channel === 'text' ? ' <span class="pill info">Text</span>' : ''}</td>
<td><details style="display:inline"><summary>${esc(r.subject)}</summary><pre class="mailbody">${esc(r.body)}</pre></details>${r.booking_id ? ` · <a href="/bookings/${r.booking_id}">job</a>` : ''}</td>
<td><span class="chip ${(label[r.status] || ['', 'muted'])[1]}">${(label[r.status] || [r.status])[0]}</span></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted">None yet.</p>'}
</section>`, { active: 'auto' });
}
module.exports.automationsPage = automationsPage;

// Texts the office sends from its own phone or Mac (no texting service needed).
function textsPage(groups, msg) {
  const { layout } = require('./views');
  const KIND = { nurse: ['Nurse', 'info'], firm: ['Law firm', 'warn'], client: ['Client', 'ok'] };
  const count = (k) => groups.filter((g) => g.kind === k).length;
  const cards = groups.map((g) => {
    const tel = g.e164 || '';
    const lines = g.items.map((i) => {
      const extra = [g.kind !== 'firm' && i.firm, i.where, g.kind === 'nurse' && i.phone && 'Client ' + i.phone, g.kind !== 'nurse' && i.nurse && 'Nurse ' + i.nurse].filter(Boolean);
      return `<li><span class="pill ${i.when === 'before' ? 'warn' : 'bad'}">${i.when === 'before' ? 'Before exam' : 'After exam'}</span> <a href="/bookings/${i.id}">${esc(i.client)}</a> <span class="muted">${esc(prettyDate(i.date))}${i.time ? ' · ' + esc(prettyTime(i.time)) : ''}</span> — ${esc(i.need.join(', '))}${extra.length ? `<div class="muted small">${esc(extra.join(' · '))}</div>` : ''}</li>`;
    }).join('');
    const search = [g.name, g.phone, KIND[g.kind][0], ...g.items.flatMap((i) => [i.client, i.firm, i.nurse, i.phone, i.where, i.doctor])].filter(Boolean).join(' ').toLowerCase();
    return `<section class="card ntx${g.textedAt ? ' done' : ''}" data-kind="${g.kind}" data-s="${esc(search)}"><h2><span class="chip ${KIND[g.kind][1]}">${KIND[g.kind][0]}</span> ${esc(g.name)} <span class="muted">${esc(g.phone || 'No mobile number on file')}</span>${g.urgent && !g.textedAt ? ' <span class="chip bad">Exam today or tomorrow</span>' : ''}${g.textedAt ? ` <span class="chip ok">Texted today ${esc(g.textedAt)}</span>` : ''}</h2>
<ul class="ntxlist">${lines}</ul>
<textarea class="ntxbody" rows="${Math.min(16, g.text.split(String.fromCharCode(10)).length + 1)}" aria-label="Text to ${esc(g.name)}">${esc(g.text)}</textarea>
<div class="ntxbtns">${tel ? `<a class="btn small ntxsend" data-tel="${esc(tel)}" href="sms:${esc(tel)}">Text ${esc(g.name.split(/[ ,]/)[0])}</a>` : `<a class="btn ghost small" href="/bookings/${g.items[0].id}">Add a mobile number</a>`}
<button type="button" class="btn ghost small ntxcopy">Copy text</button>
<a class="btn ghost small ntxme" href="#">Test: send to my phone</a>
<form method="post" action="/texts/done" class="inline"><input type="hidden" name="key" value="${esc(g.key)}"><button class="btn ghost small">${g.textedAt ? 'Texted again' : 'Mark as texted'}</button></form></div></section>`;
  }).join('');
  return layout('Texts to send', `
${flash(msg)}
<div class="head"><h1>Texts to send <span class="muted">${groups.length}</span></h1><div><a class="btn ghost small" href="/automations">Automatic messages</a></div></div>
<section class="card"><p>Everyone who still owes something, with the text already written. <strong>Text</strong> opens Messages on this phone or Mac with the person and the words filled in, you press send. You can change the words in the box first. On a Windows computer use <strong>Copy text</strong>. Then press <strong>Mark as texted</strong> so the team sees it is done and it is saved in Job Notes.</p>
<p class="muted small">Nurses: prep call not done (exam in the next 3 days), summary or audio not uploaded (last 30 days). Law firms: anything still missing for an exam in the next 14 days. Clients: reminder for an exam in the next 3 days.</p>
<div class="ntxtools"><input type="search" class="ntxsearch" placeholder="Search by name, phone, client, law firm or nurse…" aria-label="Search texts" autofocus>
<span class="ntxtabs"><button type="button" class="btn small" data-k="">All ${groups.length}</button><button type="button" class="btn ghost small" data-k="nurse">Nurses ${count('nurse')}</button><button type="button" class="btn ghost small" data-k="firm">Law firms ${count('firm')}</button><button type="button" class="btn ghost small" data-k="client">Clients ${count('client')}</button></span></div>
<div class="ntxmine"><label>Try it on yourself first: <input type="tel" class="ntxmynum" placeholder="Your mobile number"></label> <span class="muted small">Then press “Test: send to my phone” on any text below. It opens Messages addressed to you, not to them.</span></div></section>
${cards || '<section class="card"><p>Nothing to send. Everyone is caught up.</p></section>'}
<p class="muted ntxnone" style="display:none">Nobody matches that search.</p>
<script>
(function () {
  var kind = '', q = document.querySelector('.ntxsearch'), mine = document.querySelector('.ntxmynum');
  try { mine.value = localStorage.getItem('myMobile') || ''; } catch (e) {}
  mine.addEventListener('input', function () { try { localStorage.setItem('myMobile', mine.value); } catch (e) {} });
  function filter() {
    var v = q.value.trim().toLowerCase(), shown = 0;
    [].forEach.call(document.querySelectorAll('.ntx'), function (c) {
      var ok = (!kind || c.getAttribute('data-kind') === kind) && (!v || c.getAttribute('data-s').indexOf(v) >= 0);
      c.style.display = ok ? '' : 'none'; if (ok) shown++;
    });
    document.querySelector('.ntxnone').style.display = shown || !document.querySelector('.ntx') ? 'none' : '';
  }
  q.addEventListener('input', filter);
  function body(el) { return encodeURIComponent(el.closest('.ntx').querySelector('.ntxbody').value); }
  document.addEventListener('click', function (e) {
    var tab = e.target.closest('.ntxtabs button');
    if (tab) { kind = tab.getAttribute('data-k'); [].forEach.call(document.querySelectorAll('.ntxtabs button'), function (b) { b.classList.toggle('ghost', b !== tab); }); filter(); return; }
    var a = e.target.closest('.ntxsend');
    if (a) { a.href = 'sms:' + a.getAttribute('data-tel') + '?&body=' + body(a); return; }
    var me = e.target.closest('.ntxme');
    if (me) {
      var d = mine.value.replace(/[^0-9]/g, ''); if (d.length === 11 && d.charAt(0) === '1') d = d.slice(1);
      if (d.length !== 10) { e.preventDefault(); mine.focus(); alert('Type your own 10-digit mobile number in the box at the top first.'); return; }
      me.href = 'sms:+1' + d + '?&body=' + body(me); return;
    }
    var b = e.target.closest('.ntxcopy'); if (!b) return;
    var t = b.closest('.ntx').querySelector('.ntxbody');
    t.select();
    var ok = function () { b.textContent = 'Copied'; setTimeout(function () { b.textContent = 'Copy text'; }, 1500); };
    if (navigator.clipboard) navigator.clipboard.writeText(t.value).then(ok, function () { document.execCommand('copy'); ok(); });
    else { document.execCommand('copy'); ok(); }
  });
})();
</script>`, { active: 'auto' });
}
module.exports.textsPage = textsPage;

module.exports.setFirmNew = setFirmNew;

// Office: all in-app conversations in one place, and a box to start a new one.
function messagesPage(threads, people, msg) {
  const { layout } = require('./views');
  const unread = threads.reduce((n, th) => n + (th.unread ? 1 : 0), 0);
  const bubble = (x, th) => `<div class="note ${x.author === 'office' ? 'mine' : 'theirs'}"><div class="nmeta">${x.author === 'office' ? 'Office' : esc(th.who)} · ${esc(prettyStamp(x.created_at))}${x.author === 'office' ? (x.seen_at ? ' · Seen' : ' · Not opened yet') : ''}</div><div class="nbody">${esc(x.body).replace(/\n/g, '<br>')}</div></div>`;
  const form = (id, party, hint) => `<form method="post" action="/bookings/${id}/note" class="noteform"><input type="hidden" name="to" value="${party}"><input type="hidden" name="back" value="messages"><textarea name="body" rows="2" maxlength="4000" required placeholder="${hint}"></textarea><button class="btn small">Send message</button></form>`;
  const convo = threads.map((th) => {
    const last = th.list[th.list.length - 1];
    return `<details class="mthread${th.unread ? ' unread' : ''}" data-s="${esc([th.who, th.client, th.party === 'firm' ? 'law firm' : 'nurse'].join(' ').toLowerCase())}"${th.unread ? ' open' : ''}>
<summary><span class="chip ${th.party === 'firm' ? 'warn' : 'info'}">${th.party === 'firm' ? 'Law firm' : 'Nurse'}</span> <strong>${esc(th.who)}</strong> <span class="muted">about ${esc(th.client || 'exam')} · ${esc(prettyDate(th.date))}</span>${th.unread ? ` <span class="badge">${th.unread} new</span>` : ''}
<span class="mlast">${last.author === 'office' ? 'You: ' : ''}${esc(last.body.length > 110 ? last.body.slice(0, 110) + '…' : last.body)} <span class="muted small">· ${esc(prettyStamp(last.created_at))}</span></span></summary>
<div class="thread">${th.list.map((x) => bubble(x, th)).join('')}</div>
${form(th.id, th.party, 'Reply to ' + esc(th.who))}
<p class="mlinks"><a href="/bookings/${th.id}#activity">Open the job</a>${th.unread ? ` · <form method="post" action="/messages/read/${th.id}/${th.party}" class="inline"><button class="linkbtn">Mark as read</button></form>` : ''}</p></details>`;
  }).join('');
  const rows = people.flatMap((b) => {
    const row = (party, who, onApp) => `<details class="mnew" data-s="${esc([who, b.client_name, b.law_firm, b.requested_by, party === 'firm' ? 'law firm' : 'nurse'].filter(Boolean).join(' ').toLowerCase())}" hidden>
<summary><span class="chip ${party === 'firm' ? 'warn' : 'info'}">${party === 'firm' ? 'Law firm' : 'Nurse'}</span> <strong>${esc(who)}</strong> <span class="muted">about ${esc(b.client_name || 'exam')} · ${esc(prettyDate(b.dme_date))}</span>${onApp ? '' : ' <span class="chip bad">No email on file</span>'}</summary>
${onApp ? form(b.id, party, 'Message ' + esc(who)) : `<p class="muted">${party === 'firm' ? 'There is no email on file for this law firm contact, so a message would not reach anyone. Add the requester email on the job first.' : 'This nurse has no email on file, so a message would not reach anyone. Add it under Nurses, ZIPs and emails.'}</p>`}</details>`;
    return [b.nurse_id ? row('nurse', b.nurse_name || 'Nurse', b.nurse_on_app) : '', row('firm', b.law_firm || b.requested_by || 'Law firm', b.firm_on_app)];
  }).join('');
  return layout('Messages', `
${flash(msg)}
<div class="head"><h1>Messages${unread ? ` <span class="badge">${unread} new</span>` : ''}</h1><div><a class="btn ghost small" href="/automations">Automatic messages</a> <a class="btn ghost small" href="/texts">Texts to send</a> <a class="btn ghost small" href="/emails">All emails</a></div></div>
<section class="card mcompose"><h2>Send a new message</h2>
<p class="muted">Type a nurse, law firm or client name, pick the exam, write your message. It goes to them by email and shows in their Nutris account. When they reply, by email or in their account, the reply appears here.</p>
<input type="search" class="msearch" placeholder="Who do you want to message? Type a nurse, law firm or client name…" aria-label="Find someone to message" autofocus>
<div class="mresults">${rows}</div><p class="muted small mhint">Start typing to find someone.</p></section>
<section class="card"><h2>Conversations <span class="count">${threads.length}</span></h2>
${threads.length > 4 ? '<input type="search" class="csearch" placeholder="Search conversations…" aria-label="Search conversations">' : ''}
${convo || '<p class="muted">No messages yet. Send the first one with the box above.</p>'}</section>
<script>
(function () {
  var q = document.querySelector('.msearch'), hint = document.querySelector('.mhint'), rows = document.querySelectorAll('.mnew');
  q.addEventListener('input', function () {
    var v = q.value.trim().toLowerCase(), n = 0;
    [].forEach.call(rows, function (r) { var ok = v.length > 1 && r.getAttribute('data-s').indexOf(v) >= 0 && n < 30; r.hidden = !ok; if (ok) n++; });
    hint.textContent = v.length < 2 ? 'Start typing to find someone.' : n ? (n >= 30 ? 'Showing the first 30. Type more to narrow it down.' : 'Click a name to write the message.') : 'Nobody found. Only exams from the last 30 days and the next 60 days are listed.';
  });
  var c = document.querySelector('.csearch');
  if (c) c.addEventListener('input', function () { var v = c.value.trim().toLowerCase(); [].forEach.call(document.querySelectorAll('.mthread'), function (r) { r.style.display = !v || r.getAttribute('data-s').indexOf(v) >= 0 ? '' : 'none'; }); });
})();
</script>`, { active: 'auto' });
}
module.exports.messagesPage = messagesPage;

// Office: the Xero section. Connection, settings, and every invoice with its state in Xero.
function xeroPage(st, rows, accounts, redirectUri, msg) {
  const { layout, xeroWord, feeNumber, showInv } = require('./views');
  const $ = (n) => '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const amount = (b) => (b.items_total != null ? b.items_total : require('./fees').parts(b).total);
  const waiting = rows.filter((b) => b.invoice_sent_at && !b.xero_invoice_id).length;
  const setup = `<section class="card"><h2>Set up Xero <span class="chip warn">Not set up yet</span></h2>
<p>This connects Nutris to the company's Xero so invoices go into the books by themselves. The owner of the Xero account does this once, about ten minutes.</p>
<ol class="xsteps">
<li>Go to <strong>developer.xero.com</strong>, sign in with the Xero login, and open <strong>My Apps → New app</strong>.</li>
<li>App name: <strong>Nutris App</strong>. Integration type: <strong>Web app</strong>. Company URL: <strong>https://nutrisconsulting.com</strong>.</li>
<li>Redirect URI, copy this exactly: <input class="xcopy" readonly value="${esc(redirectUri)}" onclick="this.select()"></li>
<li>Create the app, open <strong>Configuration</strong>, and click <strong>Generate a secret</strong>.</li>
<li>In Render → nutris-app → <strong>Environment</strong>, add <code>XERO_CLIENT_ID</code> and <code>XERO_CLIENT_SECRET</code> with the two values Xero shows. Save. Never put them in an email or a chat.</li>
<li>When Render says Live, come back to this page and click <strong>Connect to Xero</strong>.</li>
</ol></section>`;
  const connect = `<section class="card"><h2>Connect <span class="chip warn">Keys saved, not connected</span></h2>
<p>Click the button, sign in to Xero, pick the company, and approve. Tip: pick <strong>Demo Company</strong> first to try it safely, then connect again and pick the real company.</p>
<p><a class="btn" href="/xero/connect">Connect to Xero</a></p>
<p class="muted small">If Xero says the redirect address does not match, the Redirect URI in the Xero app must be exactly: <code>${esc(redirectUri)}</code></p></section>`;
  const live = `<section class="card"><h2>Connected to ${esc(st.org || 'Xero')} <span class="chip ok">Connected</span></h2>
${st.lastError ? `<div class="flash bad">${esc(st.lastError)}</div>` : ''}
<form method="post" action="/xero/settings" class="xset">
${st.orgs.length > 1 ? `<label>Xero company<select name="org">${st.orgs.map((o) => `<option value="${esc(o.id)}"${o.id === st.tenantId ? ' selected' : ''}>${esc(o.name)}</option>`).join('')}</select></label>` : ''}
<label>Invoices arrive in Xero as<select name="mode"><option value="DRAFT"${st.mode === 'DRAFT' ? ' selected' : ''}>Draft (someone approves them in Xero)</option><option value="AUTHORISED"${st.mode === 'AUTHORISED' ? ' selected' : ''}>Approved (awaiting payment)</option></select></label>
<label>Income account<select name="account"><option value="">Let Xero decide (drafts only)</option>${accounts.map((a) => `<option value="${esc(a.code)}"${a.code === st.account ? ' selected' : ''}>${esc(a.code)} · ${esc(a.name)}</option>`).join('')}${st.account && !accounts.some((a) => a.code === st.account) ? `<option value="${esc(st.account)}" selected>${esc(st.account)}</option>` : ''}</select></label>
<label>Payment due after<span class="xdays"><input name="terms" type="number" min="0" max="120" value="${st.terms}"> days</span></label>
<label class="check"><input type="checkbox" name="auto" value="1"${st.auto ? ' checked' : ''}> Send to Xero automatically whenever an invoice is emailed to the law firm</label>
<button class="btn small">Save settings</button>
</form>
${st.mode === 'AUTHORISED' && !st.account ? '<p class="muted small">Approved invoices need an income account. Until one is picked, invoices go in as drafts.</p>' : ''}
<div class="xacts">
<form method="post" action="/xero/sync"><button class="btn ghost small">Check Xero for payments now</button></form>
${waiting ? `<form method="post" action="/xero/send-all" onsubmit="return confirm('Send ${waiting} invoice${waiting === 1 ? '' : 's'} to Xero?')"><button class="btn ghost small">Send ${waiting} waiting invoice${waiting === 1 ? '' : 's'} to Xero</button></form>` : ''}
<form method="post" action="/xero/disconnect" onsubmit="return confirm('Disconnect Nutris from Xero? Invoices already in Xero stay as they are.')"><button class="btn ghost small">Disconnect</button></form>
</div>
<p class="muted small">Payments are checked every 30 minutes${st.lastSync ? `, last check ${esc(prettyStamp(st.lastSync.replace('T', ' ').slice(0, 19)))}` : ''}. When Xero shows an invoice as paid, it is marked Paid here. Nutris never deletes or voids anything in Xero.</p></section>`;
  const table = `<section class="card sheetcard"><h2 class="xh">Invoices and Xero <span class="count">${rows.length}</span></h2>
${rows.length ? `<div class="sheetscroll"><table class="sheet"><thead><tr><th>Invoice #</th><th>Client</th><th>Law firm</th><th>Exam date</th><th class="num">Amount</th><th>Emailed</th><th>In Xero</th><th></th></tr></thead><tbody>
${rows.map((b) => `<tr><td><a href="/bookings/${b.id}#invoice">${esc(showInv(b) || b.id)}</a></td><td>${esc(b.client_name || '')}</td><td>${esc(b.law_firm || '')}</td><td>${esc(prettyDate(b.dme_date))}</td><td class="num">${$(amount(b))}</td>
<td>${b.invoice_sent_at ? esc(prettyDate(b.invoice_sent_at.slice(0, 10))) : '<span class="muted">Not yet</span>'}</td>
<td>${b.xero_invoice_id ? `<span class="chip ${b.xero_status === 'PAID' ? 'ok' : 'info'}">${esc(xeroWord(b.xero_status))}</span>${b.xero_amount_due != null && b.xero_status !== 'PAID' ? ` <span class="muted small">${$(b.xero_amount_due)} due</span>` : ''}` : '<span class="chip muted">Not in Xero</span>'}${b.xero_error ? `<div class="xerr">${esc(b.xero_error)}</div>` : ''}</td>
<td class="xrow">${st.connected && !['PAID', 'VOIDED', 'DELETED'].includes(b.xero_status) ? `<form method="post" action="/xero/send/${b.id}"><button class="btn ghost small">${b.xero_invoice_id ? 'Update' : 'Send to Xero'}</button></form>` : ''}${b.xero_invoice_id ? ` <a class="btn ghost small" target="_blank" rel="noopener" href="https://go.xero.com/AccountsReceivable/View.aspx?InvoiceID=${encodeURIComponent(b.xero_invoice_id)}">Open in Xero</a>` : ''}</td></tr>`).join('')}
</tbody></table></div>` : '<p class="muted" style="padding:0 18px 16px">No invoices have been emailed yet. Once one is, it shows here with its Xero status.</p>'}</section>`;
  return layout('Xero', `
${flash(msg)}
<div class="head"><h1>Xero</h1><div><a class="btn ghost small" href="/invoices">Back to Invoices</a></div></div>
${!st.configured ? setup : !st.connected ? connect : live}
${table}`, { active: 'invoices' });
}
module.exports.xeroPage = xeroPage;
