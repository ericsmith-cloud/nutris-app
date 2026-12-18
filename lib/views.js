// HTML pages. Plain server-rendered HTML, works on phones and desktops.
// Changes whenever style.css changes, so browsers never keep an old copy.
const CSS_VERSION = require('node:crypto').createHash('sha1').update(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'public', 'style.css'))).digest('hex').slice(0, 10);
const { prettyStamp, addDays } = require('./util');
const { STATES, STATE_NAMES, DOC_STATUSES, MISSING, esc, prettyDate, prettyTime, digits, daysBetween, today } = require('./util');

// Every office email opens a Gmail draft from the office inbox (OFFICE_EMAIL on Render).
const OFFICE_EMAIL = process.env.OFFICE_EMAIL || 'WeDoDMEs@nutrisconsulting.com';
function gmailCompose(to, subject, body) {
  const e = encodeURIComponent;
  return `https://mail.google.com/mail/?view=cm&fs=1&authuser=${e(OFFICE_EMAIL)}&to=${e(to || '')}&su=${e(subject || '')}&body=${e(body || '')}`;
}

// Unread nurse-note count for the office menu; the server sets it on each signed-in office request.
// Invoice number as the office sees it: the automatic N-123 shows as plain 123. Invoices sent out and Xero keep the full number.
const showInv = (b) => (b.invoice_number === `N-${b.id}` ? String(b.id) : String(b.invoice_number || ''));
const customInv = (b) => (b.invoice_number && b.invoice_number !== `N-${b.id}` ? b.invoice_number : '');
// Doctor suggestions for the office job form: a function, so the list is only read when a form is drawn.
let DOCTORS = () => [];
function setDoctors(fn) { DOCTORS = fn || (() => []); }
// Learned lists for the office job form (law firms, attorneys, requesters). Read only when a form is drawn.
let LISTS = () => ({ firms: [], attorneys: [], requesters: [] });
function setLists(fn) { LISTS = fn || LISTS; }
// A stored name split for the two name boxes: the last word is the last name, the rest is the first name.
const nameParts = (v) => {
  if (v && (v.client_first || v.client_last)) return [v.client_first || '', v.client_last || ''];
  const full = String((v && v.client_name) || '').trim();
  const w = full.split(/\s+/).filter(Boolean);
  if (w.length < 2) return [w[0] || '', ''];
  // Older names carry extras after the name ("Jane Doe, DOL 01/02/23"): keep everything after the first word together as the last name.
  if (/[,0-9]/.test(full)) return [w[0], w.slice(1).join(' ')];
  return [w.slice(0, -1).join(' '), w[w.length - 1]];
};
const fees = require('./fees');
let EXTRA_NAMES = () => [];
function setExtraNames(fn) { EXTRA_NAMES = fn || EXTRA_NAMES; }
// Two boxes for a person's name, stored together as one name. New entries need both; an older record that only has one word can still be saved.
function nameBoxes(key, prefix, v = {}, { required = false, firstAttrs = '', lastAttrs = '' } = {}) {
  const typed = v[key + '_first'] != null || v[key + '_last'] != null;
  const [a, b] = typed ? [v[key + '_first'] || '', v[key + '_last'] || ''] : nameParts({ client_name: v[key] });
  const lastReq = required && (!v.id || !!b);
  const lab = (w) => (prefix ? `${prefix} ${w} name` : `${w[0].toUpperCase()}${w.slice(1)} name`);
  return `<label>${lab('first')}${required ? ' *' : ''}<input name="${key}_first" value="${esc(a)}" ${required ? 'required' : ''} ${firstAttrs}></label>
    <label>${lab('last')}${lastReq ? ' *' : ''}<input name="${key}_last" value="${esc(b)}" ${lastReq ? 'required' : ''} ${lastAttrs}></label>`;
}
let XERO_ON = false;
function setXero(on) { XERO_ON = !!on; }
const xeroWord = (st) => ({ DRAFT: 'draft', SUBMITTED: 'awaiting approval', AUTHORISED: 'awaiting payment', PAID: 'paid', VOIDED: 'voided', DELETED: 'deleted' }[st] || String(st || 'sent').toLowerCase());
let CURRENT_UNREAD = 0;
function setUnread(n) { CURRENT_UNREAD = n || 0; }
// The site's own address for links inside reminder emails (set per request by the server).
let APP_URL = '';
function setAppUrl(u) { APP_URL = u || ''; }
const addDocsLink = (b) => (b && b.upload_token && APP_URL ? `${APP_URL}/u/${b.upload_token}` : '');

// Temporary holiday look for the office pages: a Santa hat on the logo and light snow. Turns itself off after December 31, 2026.
const HOLIDAY = () => today() <= '2026-12-31' && process.env.HOLIDAY_OFF !== '1';
const SANTA_HAT = `<svg class="santahat" viewBox="0 0 64 56" aria-hidden="true"><path d="M8 40 C12 18 28 6 44 8 C54 10 60 20 58 30 C52 22 44 20 38 24 C44 30 46 36 46 40 Z" fill="#D62828"/><path d="M44 8 C54 10 60 20 58 30 C56 27 53 24 50 23 C52 17 49 11 44 8 Z" fill="#B71C1C"/><rect x="3" y="37" width="48" height="12" rx="6" fill="#fff" stroke="#DDE6EE" stroke-width="1"/><circle cx="57" cy="32" r="6" fill="#fff" stroke="#DDE6EE" stroke-width="1"/></svg>`;
const SNOW = `<div class="snow" aria-hidden="true">${Array.from({ length: 16 }, (_, i) => `<i style="left:${(i * 6.4 + (i % 3) * 1.7).toFixed(1)}%;animation-duration:${11 + (i * 7) % 9}s;animation-delay:-${(i * 3) % 13}s;font-size:${12 + (i * 5) % 12}px">❄</i>`).join('')}</div>`;

function layout(title, body, { nav = true, active = '', wide = false, unread = 0, help } = {}) {
  const helpAud = help === undefined ? (nav ? 'office' : '') : help;
  unread = unread || CURRENT_UNREAD;
  const link = (href, label, key) => `<a href="${href}" class="${active === key ? 'on' : ''}">${label}</a>`;
  return `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · Nutris</title>
<link rel="stylesheet" href="/style.css?v=${CSS_VERSION}">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png?v=2"><link rel="icon" type="image/png" sizes="96x96" href="/favicon-96.png?v=2">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/manifest.webmanifest">
<meta name="theme-color" content="#FFFFFF">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Nutris">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
</head><body>
${nav ? `<script>try{if(localStorage.getItem('calTheme')==='dark')document.documentElement.classList.add('pgdark');}catch(e){}</script>` : ''}
${process.env.TEST_SITE === '1' ? `<div class="testbar">TEST COPY · made-up data only · nothing here reaches real nurses, law firms or clients${nav ? ' · <a href="/test">Test tools</a>' : ''}</div>` : ''}
${nav ? `<header class="top"><a href="/" class="brand"><img src="/logo.png" alt="Nutris" width="310" height="115">${HOLIDAY() ? SANTA_HAT : ''}</a><nav>
${link('/', 'Today', 'today')}${link('/dispatch', 'Dispatch', 'dispatch')}${link('/bookings', 'Jobs', 'bookings')}${link('/nurses', 'Nurses', 'nurses')}${link('/invoices', 'Invoices', 'invoices')}${link('/firms', 'Law firms', 'firms')}${link('/messages', `Messages${CURRENT_UNREAD ? ` <span class="badge">${CURRENT_UNREAD}</span>` : ''}`, 'auto')}${link('/videos', 'Video library', 'videos')}
<span class="livedot" title="Connecting…"></span><a href="/bookings/new" class="btn small">+ Job</a><a href="/logout" class="out">Sign out</a></nav></header>` : ''}
<main class="${wide ? 'wide' : ''}">${body}</main>
<script src="/grid.js?v=${CSS_VERSION}" defer></script><script src="/addr.js?v=${CSS_VERSION}" defer></script><script src="/learn.js?v=${CSS_VERSION}" defer></script>
<footer class="foot">${nav ? '<a href="/backup">Backups</a> · ' : ''}<a href="/privacy">Privacy</a> · <a href="/terms">Terms</a> · Nutris Legal Nurse Consultants · The Premier DME Authority since 2010 · <a href="tel:+18339336363">1-833-WE-DO-DME’s</a> · <a href="mailto:WeDoDMEs@nutrisconsulting.com">WeDoDMEs@nutrisconsulting.com</a></footer>
${helpAud ? require('./help').helpWidget(helpAud) : ''}
${nav ? `<script>(function(){
  if(window.self!==window.top){document.documentElement.classList.add('inframe');
    document.addEventListener('click',function(e){var a=e.target.closest('a[href]');if(!a)return;var h=a.getAttribute('href');
      if(h==='/bookings'||h==='/firms'||h==='/nurses'){e.preventDefault();parent.postMessage('nutris-close',location.origin);return;}
      if(h.charAt(0)==='#'||h.indexOf('tel:')===0||h.indexOf('sms:')===0||h.indexOf('/docs/')===0||h.indexOf(location.pathname)===0||/^[/](bookings|firms|nurses)[/][0-9]+(#.*)?$/.test(h))return;
      a.target='_top';});
    return;}
  var loads=0,ov=null;
  function close(){if(!ov)return;ov.remove();ov=null;document.body.style.overflow='';if(loads>1)location.reload();}
  function open(url){ov=document.createElement('div');ov.className='jobpop';
    ov.innerHTML='<div class="jobpopbox"><button class="jobpopx" aria-label="Close">×</button><iframe title="Job"></iframe></div>';
    document.body.appendChild(ov);document.body.style.overflow='hidden';loads=0;var f=ov.querySelector('iframe');
    f.addEventListener('load',function(){loads++;});f.src=url;
    ov.addEventListener('click',function(e){if(e.target===ov||e.target.classList.contains('jobpopx'))close();});}
  window.addEventListener('message',function(e){if(e.origin===location.origin&&e.data==='nutris-close')close();});
  document.addEventListener('keydown',function(e){if(e.key==='Escape')close();});
  document.addEventListener('click',function(e){if(e.metaKey||e.ctrlKey||e.shiftKey||e.button)return;
    var a=e.target.closest('a[href]');if(!a||!a.closest('main')||a.closest('.job'))return;
    var hh=a.getAttribute('href');
    if(!(/^[/]bookings[/][0-9]+(#.*)?$/.test(hh)||(a.closest('.hsheet')&&/^[/](firms|nurses)[/][0-9]+$/.test(hh))))return;
    e.preventDefault();open(a.getAttribute('href'));});
})();</script>
<script>(function(){
  if(!window.EventSource)return;
  var path=location.pathname,pending=false,dirty=false,lastRev=${require('./live').rev()},timer=null,bar=null,mute=0;
  var mB=path.match(/^[/]bookings[/]([0-9]+)$/);
  var lists=['/','/dispatch','/bookings','/invoices','/nurses','/firms','/notes','/emails','/automations','/messages'];
  var watch=lists.indexOf(path)>=0||!!mB||/^[/](nurses|firms)[/][0-9]+$/.test(path);
  try{var s=sessionStorage.getItem('liveY');if(s){sessionStorage.removeItem('liveY');var o=JSON.parse(s);if(o.p===path){var go=function(){window.scrollTo(0,o.y);};if('scrollRestoration' in history)history.scrollRestoration='manual';go();document.addEventListener('DOMContentLoaded',go);window.addEventListener('load',function(){go();setTimeout(go,0);setTimeout(go,120);});}}}catch(e){}
  var keepY=function(){try{sessionStorage.setItem('liveY',JSON.stringify({p:path,y:window.scrollY}));}catch(e){}};
  document.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('.calcard a[href]');if(a&&a.getAttribute('href').indexOf('#calendar')>=0)keepY();},true);
  document.addEventListener('submit',function(e){if(e.target.closest&&e.target.closest('.calcard')&&(e.target.getAttribute('method')||'get').toLowerCase()==='get')keepY();},true);
  document.addEventListener('change',function(e){if(e.target.closest&&e.target.closest('.calfilter, .calgo'))keepY();},true);
  document.addEventListener('input',function(e){var f=e.target.closest&&e.target.closest('form');if(f&&(f.getAttribute('method')||'').toLowerCase()==='post')dirty=true;},true);
  document.addEventListener('submit',function(){dirty=false;pending=false;},true);
  var of=window.fetch;if(of)window.fetch=function(u,o){if(o&&String(o.method||'').toUpperCase()==='POST')mute=Date.now()+4000;return of.apply(this,arguments);};
  function typing(){var a=document.activeElement;if(!a||a===document.body)return false;var t=a.tagName;return t==='INPUT'||t==='TEXTAREA'||t==='SELECT'||a.isContentEditable;}
  function sticky(){if(dirty)return true;
    var q=document.querySelectorAll('main input[type=search],main input[data-search],main .dnfilter,main .djsearch');for(var i=0;i<q.length;i++)if(q[i].value)return true;
    var h=document.querySelectorAll('main .harr');for(var j=0;j<h.length;j++)if(h[j].textContent)return true;
    return false;}
  function busy(){if(document.querySelector('.jobpop'))return true;if(typing())return true;
    var u=document.querySelectorAll('.jdropstat,.ldstat');for(var i=0;i<u.length;i++)if(u[i].textContent.indexOf('Uploading')===0)return true;return false;}
  function refresh(){try{sessionStorage.setItem('liveY',JSON.stringify({p:path,y:window.scrollY}));}catch(e){}
    var u=new URL(location.href);u.searchParams.delete('msg');if(u.href===location.href)location.reload();else location.replace(u.href);}
  function showBar(){if(bar)return;bar=document.createElement('button');bar.type='button';bar.className='livebar';bar.textContent='Your team made changes · Click to refresh';bar.onclick=refresh;document.body.appendChild(bar);}
  function tryApply(){if(!pending||document.hidden)return;if(sticky()){showBar();return;}if(busy())return;refresh();}
  function changed(){pending=true;clearTimeout(timer);timer=setTimeout(tryApply,1200);}
  setInterval(tryApply,1500);document.addEventListener('visibilitychange',tryApply);
  function flash(td){td.classList.remove('livehit');void td.offsetWidth;td.classList.add('livehit');}
  function cell(ev){var tds=document.querySelectorAll('.hsheet tr[data-id="'+ev.b+'"] td[data-f="'+ev.f+'"]');if(!tds.length)return false;
    for(var i=0;i<tds.length;i++){var td=tds[i];
      if('color' in ev){td.className=td.className.split(' ').filter(function(c){return c.indexOf('hl-')!==0;}).join(' ')+(ev.color?' hl-'+ev.color:'');flash(td);continue;}
      if(td===document.activeElement)continue;
      var a=td.querySelector('a');if(a)a.textContent=ev.v||'—';else{td.textContent=ev.v;td.title=ev.v;}if(ev.f!=='language')td.classList.toggle('blank',!ev.v);(function(tr){if(tr&&tr.dataset&&tr.dataset.id)tr.classList.toggle('r-miss',tr.dataset.miss==='1'||(tr.dataset.cells==='1'&&!!tr.querySelector('td.blank')));})(td.parentNode);if(window.hsRestripe)window.hsRestripe();flash(td);}
    return true;}
  var dot=document.querySelector('.livedot');
  function state(on){if(dot){dot.className='livedot'+(on?' on':'');dot.title=on?'Live: changes from your team show up on their own':'Reconnecting…';}}
  try{if(window.Notification&&Notification.permission==='default'){var askN=function(){document.removeEventListener('click',askN);try{Notification.requestPermission();}catch(e){}};document.addEventListener('click',askN);}}catch(e){}
  var es=new EventSource('/live');
  es.onopen=function(){state(true);};
  es.onerror=function(){state(false);};
  es.onmessage=function(m){var ev;try{ev=JSON.parse(m.data);}catch(e){return;}
    if(ev.t==='hello'){if(ev.rev!==lastRev&&watch)changed();lastRev=ev.rev;return;}
    lastRev=ev.rev;
    if(ev.t==='msg'){var txt='New message from '+ev.from+(ev.about?' about '+ev.about:'');var link='/bookings/'+ev.b+'#activity';
      var bx=document.createElement('a');bx.className='msgtoast';bx.href=link;bx.textContent=txt+' · Open';document.body.appendChild(bx);setTimeout(function(){if(bx.parentNode)bx.parentNode.removeChild(bx);},60000);
      try{if(window.Notification&&Notification.permission==='granted'){var nt=new Notification('Nutris',{body:txt});nt.onclick=function(){window.focus();location.href=link;};}}catch(e){}
      return;}
    if(ev.t==='cell'&&cell(ev))return;
    if(Date.now()<mute||!watch)return;
    if(mB&&ev.b!==Number(mB[1]))return;
    changed();};
})();</script>` : ''}
<script>(function(){try{var z=Intl.DateTimeFormat().resolvedOptions().timeZone;if(!z)return;var want='tz='+encodeURIComponent(z);if(document.cookie.split('; ').indexOf(want)>=0)return;document.cookie=want+'; path=/; max-age=31536000; samesite=lax';if(!sessionStorage.getItem('tzset')){sessionStorage.setItem('tzset','1');location.reload();}}catch(e){}})();</script>
</body></html>`;
}

// How close the exam is. Only upcoming, not-cancelled bookings get one.
// Urgent: within 2 days. Important: 3 days to 2 weeks. Soon: more than 2 weeks out.
function urgency(b) {
  if (!b || b.cancelled || !b.dme_date) return null;
  const d = daysBetween(today(), b.dme_date);
  if (d < 0) return null;
  if (d <= 2) return ['Urgent', 'urgent', d];
  if (d <= 14) return ['Important', 'important', d];
  return ['Soon', 'soon', d];
}
const urgencyChip = (b) => { const u = urgency(b); return u ? `<span class="chip ${u[1]}">${u[0]}</span>` : ''; };

// What still needs doing on a booking, in plain words.
function todo(b) {
  const out = [];
  if (!b.nurse_id) out.push('Needs a nurse');
  if (MISSING.includes(b.demand_status)) out.push('Demand letter');
  if (MISSING.includes(b.response_status)) out.push('Response letter');
  if (b.nurse_id && !b.client_called) out.push('Prep call');
  return out;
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
  <p class="small" style="margin-top:14px"><a href="/nurse/login">Nurses sign in here</a> · <a href="/">Back to the home page</a></p>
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
    <span>${esc(b.law_firm || '')}${b.city ? ' · ' + esc(b.city) : ''}, ${esc(b.state)}${b.language && !/^english/i.test(b.language) ? ` · <span class="lang">${esc(b.language)}</span>` : ''}</span></div>
  <div class="who">${urgencyChip(b)} ${b.nurse_name ? `<span class="pill ok">${esc(b.nurse_name)}</span>` : '<span class="pill bad">No nurse</span>'}${b.source === 'form' && !b.nurse_name ? ' <span class="pill new">New request</span>' : ''}${extra}</div>
</a>`;
}

// One-line row for the wide Today lists: date | client | firm | place | tags.
function lineRow(b, extra = '') {
  const lang = b.language && !/^english/i.test(b.language) ? `<span class="lang">${esc(b.language)}</span>` : '';
  return `<a class="lrow" href="/bookings/${b.id}">
  <span class="lwhen"><b>${esc(shortDay(b.dme_date))}</b> ${esc(prettyTime(b.dme_time))}</span>
  <span class="lclient" title="${esc(b.client_name)}">${esc(b.client_name)}</span>
  <span class="lfirm" title="${esc(b.law_firm || '')}">${esc(b.law_firm || '—')}</span>
  <span class="lplace">${esc([b.city, b.state].filter(Boolean).join(', '))}${lang ? ' ' + lang : ''}</span>
  <span class="ltags">${urgencyChip(b)} ${b.nurse_name ? `<span class="pill ok">${esc(b.nurse_name)}</span>` : '<span class="pill bad">No nurse</span>'}${extra}</span>
</a>`;
}
const shortDay = (ymd) => new Date(ymd + 'T00:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

// Full-width list showing the first few rows, with the rest behind "Show all".
function wideSection(title, rows, empty, max = 6) {
  const head = `<div class="lhead"><span>Exam</span><span>Client</span><span>Law firm</span><span>Where</span><span></span></div>`;
  return `<section class="card wlist"><h2>${title} <span class="count">${rows.length}</span></h2>
${rows.length ? head + rows.slice(0, max).join('') + (rows.length > max ? `<details class="lmore"><summary>Show all ${rows.length}</summary>${rows.slice(max).join('')}</details>` : '') : `<p class="muted">${empty}</p>`}</section>`;
}

function section(title, rows, empty) {
  return `<section class="card"><h2>${title} <span class="count">${rows.length}</span></h2>
${rows.length ? rows.join('') : `<p class="muted">${empty}</p>`}</section>`;
}

// Email to the firm asking for whichever letters are missing.
function lettersMailto(b) {
  const missing = [];
  if (MISSING.includes(b.demand_status)) missing.push('demand letter');
  if (MISSING.includes(b.response_status)) missing.push('response or objection letter');
  if (!missing.length || !b.requested_email) return '';
  const subject = `Documents needed: ${b.client_name}, DME ${prettyDate(b.dme_date)}`;
  const body = `Hello${b.requested_by ? ' ' + b.requested_by.split(' ')[0] : ''},\n\nFor ${b.client_name}'s defense medical exam on ${prettyDate(b.dme_date)}${b.dme_time ? ' at ' + prettyTime(b.dme_time) : ''}, we still need the ${missing.join(' and the ')}.${addDocsLink(b) ? `\n\nClick here to add the documents straight to this exam (no sign-in needed):\n${addDocsLink(b)}\n\nOr reply to this email with the file attached.` : '\n\nYou can reply to this email with the file attached.'}\n\nThank you for choosing Nutris\n1-833-WE-DO-DME’s`;
  return gmailCompose(b.requested_email, subject, body);
}

function noteRow(x) {
  return `<a class="nrow${x.read_at ? '' : ' unread'}" href="/bookings/${x.booking_id}#activity">
  <div class="nmeta"><strong>${esc(x.author === 'firm' ? (x.law_firm || 'Law firm') : (x.nurse_name || 'Nurse'))}</strong> on <strong>${esc(x.client_name)}</strong> · exam ${esc(prettyDate(x.dme_date))} · ${esc(prettyStamp(x.created_at))}</div>
  <div class="nbody">${esc(x.body.length > 240 ? x.body.slice(0, 240) + '…' : x.body)}</div></a>`;
}

function notesPage(rows, unread) {
  return layout('Nurse notes', `
<div class="head"><h1>Nurse notes</h1></div>
<p class="muted">Notes nurses send from their app. Bold ones are unread; opening the job marks them read.</p>
<section class="card">${rows.length ? rows.map(noteRow).join('') : '<p class="muted">No notes from nurses yet.</p>'}</section>`, { active: 'notes', unread });
}

// The Urgent checklist: one row per exam in the next 2 days, four boxes, one next-step button.
function urgentBoard(rows) {
  const t = today();
  if (!rows.length) return `<section class="card urgentcard"><h2><span class="chip urgent">Urgent</span> Next 2 days</h2>
<p class="allgood">✓ All set. Every exam in the next 2 days has a nurse, both letters and a prep call.</p></section>`;
  const box = (ok, label, na, naText = 'Not needed') => `<div class="ubox ${na ? 'na' : ok ? 'ok' : 'no'}" title="${label}: ${na ? naText.toLowerCase() : ok ? 'done' : 'missing'}"><span class="uicon">${na ? '–' : ok ? '✓' : '!'}</span><span class="ulabel">${label}</span><span class="ustate">${na ? naText : ok ? 'Done' : 'Missing'}</span></div>`;
  return `<section class="card urgentcard">
<h2><span class="chip urgent">Urgent</span> Next 2 days: ${rows.length} exam${rows.length === 1 ? '' : 's'} still need${rows.length === 1 ? 's' : ''} something</h2>
<div class="ulist">
${rows.map((b, idx) => {
    const d = daysBetween(t, b.dme_date);
    const when = d <= 0 ? 'TODAY' : d === 1 ? 'TOMORROW' : 'IN 2 DAYS';
    const nurseOk = !!b.nurse_id;
    const demandOk = !MISSING.includes(b.demand_status);
    const respOk = !MISSING.includes(b.response_status);
    const callOk = !!b.client_called;
    const mail = lettersMailto(b);
    let action = '';
    if (!nurseOk) action = `<a class="btn small ubtn" href="/bookings/${b.id}#nurse">Pick a nurse</a>`;
    else if (!demandOk || !respOk) action = mail ? `<a class="btn small ubtn" href="${esc(mail)}" target="_blank" rel="noopener">Email firm for letters</a>` : `<a class="btn small ubtn" href="/bookings/${b.id}#docs">Add firm email</a>`;
    else if (!callOk && b.nurse_on_app) action = `<form method="post" action="/bookings/${b.id}/called"><button class="btn small ubtn">Mark prep call done</button></form>`;
    return `${idx === 5 ? `<details class="umore"><summary>Show all ${rows.length} urgent exams</summary><div class="ulist">` : ''}<div class="urow">
  <div class="uwhen ${d <= 0 ? 'today' : ''}"><strong>${when}</strong><span>${esc(prettyTime(b.dme_time) || 'No time')}</span></div>
  <a class="uwho" href="/bookings/${b.id}"><strong>${esc(b.client_name)}</strong><span>${esc(b.law_firm || 'No firm')} · ${esc([b.city, b.state].filter(Boolean).join(', '))}</span>
    ${b.language && !/^english/i.test(b.language) ? `<span class="lang">${esc(b.language)}</span>` : ''}</a>
  <div class="uboxes">
    ${box(nurseOk, nurseOk ? esc(b.nurse_name) : 'Nurse')}
    ${box(demandOk, 'Demand', b.demand_status === "Won't have it")}
    ${box(respOk, 'Response', b.response_status === "Won't have it")}
    ${box(callOk, 'Prep call', nurseOk && !callOk && !b.nurse_on_app, 'Not tracked')}
  </div>
  <div class="uact">${action}</div>
</div>${idx === rows.length - 1 && rows.length > 5 ? '</div></details>' : ''}`;
  }).join('')}
</div>
<p class="muted small" style="margin:8px 0 0">Prep calls count once the nurse uses the Nutris app. Until then they show "Not tracked".</p></section>`;
}

// Month calendar. month = "YYYY-MM"; rows = bookings from the first to the last day shown.
// Home-screen calendar with Month, Week and Day views. cal = { view, date, rows, filters }.
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const utc = (ymd) => new Date(ymd + 'T00:00:00Z');
const ymdOf = (d) => d.toISOString().slice(0, 10);
const shift = (ymd, days) => { const d = utc(ymd); d.setUTCDate(d.getUTCDate() + days); return ymdOf(d); };
const shiftMonth = (ymd, n) => { const d = utc(ymd.slice(0, 7) + '-01'); d.setUTCMonth(d.getUTCMonth() + n); return ymdOf(d); };
const weekStart = (ymd) => shift(ymd, -utc(ymd).getUTCDay());
const fmt = (ymd, o) => utc(ymd).toLocaleDateString('en-US', { ...o, timeZone: 'UTC' });
const byTime = (a, b) => (a.cancelled - b.cancelled) || (a.dme_time || '').localeCompare(b.dme_time || '');

function calendar({ view = 'day', date, rows, filters = {} }) {
  const t = today();
  const byDay = {};
  rows.forEach((b) => (byDay[b.dme_date] = byDay[b.dme_date] || []).push(b));
  Object.values(byDay).forEach((l) => l.sort(byTime));
  const link = (v, d) => `/?v=${v}&d=${d}${filters.hd ? `&hd=${filters.hd}` : ''}${filters.nurse ? `&nurse=${encodeURIComponent(filters.nurse)}` : ''}${filters.state ? `&state=${encodeURIComponent(filters.state)}` : ''}#calendar`;
  const live = (l) => l.filter((b) => !b.cancelled);
  const who = (b) => b.nurse_id ? esc(b.nurse_name) : b.cancelled ? 'No nurse' : 'Needs nurse';
  let title, prev, next, body, count;

  if (view === 'day') {
    const list = byDay[date] || [];
    title = fmt(date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
    prev = shift(date, -1); next = shift(date, 1);
    count = live(list).length;
    const need = live(list).filter((b) => !b.nurse_id).length;
    const docs = live(list).filter((b) => MISSING.includes(b.demand_status) || MISSING.includes(b.response_status)).length;
    const docTag = (label, st) => { const c = MISSING.includes(st) ? 'miss' : st === "Won't have it" ? 'na' : 'have'; return `<span class="dtag ${c}" title="${esc(label)}: ${esc(st || '')}">${c === 'miss' ? '✗' : c === 'na' ? '–' : '✓'} ${label}</span>`; };
    const grid = require('./dispatch').timeGrid([date], { [date]: list });
    body = `<div class="dsum"><div><b>${count}</b><span>exams</span></div><div class="${need ? 'bad' : ''}"><b>${need}</b><span>need a nurse</span></div><div class="${docs ? 'warn' : ''}"><b>${docs}</b><span>missing letters</span></div></div>
${grid}<details class="dlistwrap"><summary>Show as a list</summary><div class="dlist">${list.length ? list.map((b) => { const st = bookingStatus(b); return `<a class="drow${b.cancelled ? ' cx' : ''}" href="/bookings/${b.id}">
  <div class="dtime">${esc(prettyTime(b.dme_time) || 'No time')}</div>
  <div class="dmain"><div class="dtop"><b>${esc(b.client_name)}</b><span class="cev ${st[1]} dchip">${esc(st[0])}</span></div>
    <div class="dmeta"><span>${esc(b.law_firm || 'No firm')}</span>${b.doctor ? `<span>Dr. ${esc(String(b.doctor).replace(/^dr\.?\s*/i, ''))}</span>` : ''}<span>${esc([b.address, b.city, [b.state, b.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ') || 'No address')}</span></div></div>
  <div class="dside"><span class="dnurse${b.nurse_id || b.cancelled ? '' : ' none'}">${who(b)}</span><span class="dtags">${docTag('Demand', b.demand_status)}${docTag('Response', b.response_status)}</span></div>
</a>`; }).join('') : `<p class="dempty">No exams on this day.</p>`}</div></details>`;
  } else if (view === 'week') {
    const ws = weekStart(date);
    const we = shift(ws, 6);
    const dn = (x) => utc(x).getUTCDate();
    title = ws.slice(0, 7) === we.slice(0, 7) ? `${fmt(ws, { month: 'long' })} ${dn(ws)} – ${dn(we)}, ${we.slice(0, 4)}`
      : ws.slice(0, 4) === we.slice(0, 4) ? `${fmt(ws, { month: 'short' })} ${dn(ws)} – ${fmt(we, { month: 'short' })} ${dn(we)}, ${we.slice(0, 4)}`
      : `${fmt(ws, { month: 'short' })} ${dn(ws)}, ${ws.slice(0, 4)} – ${fmt(we, { month: 'short' })} ${dn(we)}, ${we.slice(0, 4)}`;
    prev = shift(ws, -7); next = shift(ws, 7);
    count = 0;
    const cols = [];
    for (let i = 0; i < 7; i++) {
      const d = shift(ws, i); const list = byDay[d] || []; count += live(list).length;
      cols.push(`<div class="wcol${d === t ? ' today' : ''}${i === 0 || i === 6 ? ' wkend' : ''}">
  <a class="whead" href="${link('day', d)}"><span>${DOW[i]}</span><b>${utc(d).getUTCDate()}</b>${live(list).length ? `<em>${live(list).length}</em>` : ''}</a>
  <div class="wbody">${list.map((b) => { const st = bookingStatus(b); return `<a class="wev ${st[1]}${b.cancelled ? ' cx' : ''}" href="/bookings/${b.id}" title="${esc(prettyTime(b.dme_time))} · ${esc(b.client_name)} · ${esc(b.law_firm || '')} · ${who(b)} · ${esc(st[0])}">
    <span class="wt">${esc(prettyTime(b.dme_time) || 'No time')}<i class="wn${b.nurse_id || b.cancelled ? '' : ' none'}">${who(b)}</i></span><b>${esc(b.law_firm || 'No law firm')}</b><span class="wf">${esc(b.client_name)}</span></a>`; }).join('') || '<span class="wnone">No exams</span>'}</div></div>`);
    }
    body = `<div class="wgrid">${cols.join('')}</div>`;
  } else {
    const month = date.slice(0, 7);
    const first = month + '-01';
    const start = weekStart(first);
    title = fmt(first, { month: 'long', year: 'numeric' });
    prev = shiftMonth(first, -1); next = shiftMonth(first, 1);
    count = rows.filter((b) => !b.cancelled && b.dme_date.slice(0, 7) === month).length;
    const cells = [];
    for (let i = 0; i < 42; i++) {
      const ymd = shift(start, i);
      if (i >= 35 && ymd.slice(0, 7) !== month) break;
      const dow = utc(ymd).getUTCDay();
      const list = byDay[ymd] || [];
      const shown = list.slice(0, 4);
      cells.push(`<div class="cday${ymd.slice(0, 7) !== month ? ' other' : ''}${ymd === t ? ' today' : ''}${dow === 0 || dow === 6 ? ' wkend' : ''}">
  <a class="cnum" href="${link('day', ymd)}" title="Open ${esc(prettyDate(ymd))}"><span>${utc(ymd).getUTCDate()}</span>${live(list).length ? `<em>${live(list).length}</em>` : ''}</a>
  <div class="cevents">${shown.map((b) => { const st = bookingStatus(b); return `<a class="cev ${st[1]}${b.cancelled ? ' cx' : ''}" href="/bookings/${b.id}" title="${esc(prettyTime(b.dme_time))} ${esc(b.client_name)} · ${esc(b.law_firm || '')} · ${esc(b.nurse_name || 'Needs nurse')} · ${esc(st[0])}"><b>${esc((prettyTime(b.dme_time) || '').replace(':00', '').replace(' ', '').toLowerCase())}</b> ${esc(b.client_name)}</a>`; }).join('')}
  ${list.length > 4 ? `<a class="cmore" href="${link('day', ymd)}">+ ${list.length - 4} more</a>` : ''}</div></div>`);
    }
    body = `<div class="calgrid">${DOW.map((d) => `<div class="cdow">${d}</div>`).join('')}${cells.join('')}</div>`;
  }

  const tab = (v, label) => `<a class="${view === v ? 'on' : ''}" href="${link(v, view === v ? date : (v === 'day' && date.slice(0, 7) !== t.slice(0, 7) && view === 'month' ? date.slice(0, 7) + '-01' : date))}">${label}</a>`;
  const unit = view === 'day' ? 'day' : view === 'week' ? 'week' : 'month';
  return `<section class="card calcard" id="calendar">
<script>try{if(localStorage.getItem('calTheme')==='dark'){document.getElementById('calendar').classList.add('dark');document.documentElement.classList.add('pgdark');}}catch(e){}</script>
<div class="calhead">
  <div class="calnav"><a class="btn ghost small" href="${link(view, prev)}" aria-label="Previous ${unit}">‹</a><a class="btn ghost small" href="${link(view, t)}">Today</a><a class="btn ghost small" href="${link(view, next)}" aria-label="Next ${unit}">›</a></div>
  <h2>${esc(title)} <span class="count">${count} exam${count === 1 ? '' : 's'}</span></h2>
  <div class="calview" role="tablist">${tab('day', 'Day')}${tab('week', 'Week')}${tab('month', 'Month')}</div>
  <form class="calgo" method="get" action="/"><input type="hidden" name="v" value="${esc(view)}">${filters.hd ? `<input type="hidden" name="hd" value="${esc(filters.hd)}">` : ''}${filters.nurse ? `<input type="hidden" name="nurse" value="${esc(filters.nurse)}">` : ''}${filters.state ? `<input type="hidden" name="state" value="${esc(filters.state)}">` : ''}
    <label>Go to <input type="date" name="d" value="${esc(date)}" required onchange="if(this.value)this.form.submit()" title="Pick any day to jump to it"></label></form>
  <button type="button" class="btn ghost small caltheme" title="Switch this page between the light and the dark background. Only changes it on this computer." onclick="(function(b){var c=document.getElementById('calendar'),d=c.classList.toggle('dark');document.documentElement.classList.toggle('pgdark',d);try{localStorage.setItem('calTheme',d?'dark':'light');}catch(e){}b.textContent=d?'☀ Light':'☾ Dark';})(this)">☾ Dark</button>
  <script>(function(){var b=document.querySelector('.caltheme');if(b&&document.getElementById('calendar').classList.contains('dark'))b.textContent='☀ Light';})();</script>
  <form class="calfilter" method="get" action="/#calendar"><input type="hidden" name="v" value="${esc(view)}"><input type="hidden" name="d" value="${esc(date)}">${filters.hd ? `<input type="hidden" name="hd" value="${esc(filters.hd)}">` : ''}
    <select name="nurse" onchange="this.form.submit()"><option value="">All nurses</option>${(filters.nurses || []).map((n) => `<option${n === filters.nurse ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>
    <select name="state" onchange="this.form.submit()"><option value="">All states</option>${(filters.states || []).map((n) => `<option${n === filters.state ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>
  </form>
</div>
${body}
<div class="callegend"><span class="cev bad">Needs nurse</span><span class="cev new">New request</span><span class="cev warn">Missing docs / awaiting report</span><span class="cev info">Booked</span><span class="cev ok">Done</span><span class="cev muted cx">Cancelled</span></div>
</section>`;
}

// "Hourly": the day's exams as a spreadsheet, in the office sheet's columns and colors. Cells are editable.
const HOURLY_COLS = [
  ['dme_date', 'Date of Exam', 'date'], ['law_firm', 'Attorney'], ['client_name', 'Client'],
  ['client_phone', 'Client Phone #'], ['language', 'Foreign Language'], ['nurse', 'Nurse Assigned', 'nurse'],
  ['requested_by', 'Contact'], ['requested_email', 'Email'], ['city', 'Where'], ['dme_time', 'What Time', 'time'], ['doctor', 'Doctor'],
];
// Blue on the sheet: the nurse's report and audio are in and the invoice has not gone out yet.
const readyToInvoice = (b) => !!(b.report_received || b.report_files >= 2) && !b.invoice_sent_at && !b.paid_at && !b.invoice_approved && !b.marked_complete;
function hourlySheet(date, rows, away = [], view = 'day', cal = null) {
  const mmdd = (d) => (d ? d.slice(5, 7) + d.slice(8, 10) : '');
  // Its own date control: in step with the calendar until a date is picked here, then it moves on its own.
  const own = !!(cal && cal.sheet);
  const f = (cal && cal.filters) || {};
  const q = (hd) => `/?v=${cal ? cal.view : 'day'}&d=${cal ? cal.date : date}${hd ? `&hd=${hd}` : ''}${f.nurse ? `&nurse=${encodeURIComponent(f.nurse)}` : ''}${f.state ? `&state=${encodeURIComponent(f.state)}` : ''}#hourly`;
  const calDate = date;
  if (own) { date = cal.sheet.date; rows = cal.sheet.rows; away = cal.sheet.away; view = 'day'; }
  const hgo = cal ? `<div class="hgo"><a class="btn ghost small" href="${q(shift(date, -1))}" aria-label="Previous day on the sheet">‹</a>
  <form method="get" action="/#hourly"><input type="hidden" name="v" value="${esc(cal.view)}"><input type="hidden" name="d" value="${esc(cal.date)}">${f.nurse ? `<input type="hidden" name="nurse" value="${esc(f.nurse)}">` : ''}${f.state ? `<input type="hidden" name="state" value="${esc(f.state)}">` : ''}
    <label>Sheet date <input type="date" name="hd" value="${esc(date)}" required onchange="if(this.value)this.form.submit()" title="Pick any day for the sheet. The calendar stays where it is."></label></form>
  <a class="btn ghost small" href="${q(shift(date, 1))}" aria-label="Next day on the sheet">›</a>
  ${own ? `<a class="btn ghost small" href="${q('')}" title="Show the same ${esc(cal.view)} as the calendar again">Match calendar</a>` : '<span class="chip ok" title="The sheet is showing the same dates as the calendar">In step with calendar</span>'}</div>` : '';
  // The sheet follows the calendar above it: the same day, week or month.
  const from = view === 'week' || view === '2w' ? weekStart(date) : view === 'month' ? date.slice(0, 7) + '-01' : date;
  const to = view === 'week' ? shift(from, 6) : view === '2w' ? shift(from, 13) : view === 'month' ? shift(shiftMonth(from, 1), -1) : date;
  const rangeLabel = view === 'week' || view === '2w' ? `${prettyDate(from)} to ${prettyDate(to)}` : view === 'month' ? fmt(from, { month: 'long', year: 'numeric' }) : prettyDate(date);
  if (view !== 'day') away = [];
  const list = rows.filter((b) => b.dme_date >= from && b.dme_date <= to).sort((a, z) => (view === 'day' ? (a.cancelled - z.cancelled) : a.dme_date.localeCompare(z.dme_date)) || (a.dme_time || '99').localeCompare(z.dme_time || '99'));
  // One color for the whole line: green needs a nurse, blue ready to invoice, purple something missing, yellow done.
  const tday = today();
  const rowState = (b) => {
    if (b.cancelled) return { cls: 'cx', base: false, cells: false, why: 'Cancelled' };
    const up = b.dme_date >= tday;
    const owes = [MISSING.includes(b.demand_status) && 'demand letter', MISSING.includes(b.response_status) && 'response letter'].filter(Boolean);
    const blanks = [['law_firm', 'attorney'], ['client_phone', 'client phone'], ['requested_by', 'contact'], ['requested_email', 'email'], ['city', 'where'], ['dme_time', 'time'], ['doctor', 'doctor']].filter(([k]) => !b[k]).map((x) => x[1]);
    const reportIn = !!(b.report_received || b.report_files >= 2);
    const closed = !!(b.invoice_sent_at || b.paid_at || b.invoice_approved || b.marked_complete);
    const need = up && !b.nurse_id;
    const inv = readyToInvoice(b);
    // Before the exam: letters or blank cells. After the exam: only the nurse's report and audio still count.
    const base = up ? owes.length > 0 : (!reportIn && !closed);
    const miss = base || (up && blanks.length > 0);
    const why = [need && 'Needs a nurse', inv ? 'Report and audio are in: send the invoice' : miss ? `Missing: ${(up ? [...owes, ...blanks] : ['nurse report and audio']).join(', ')}` : ''].filter(Boolean).join('. ');
    return { cls: [inv && 'r-inv', miss && 'r-miss'].filter(Boolean).join(' '), base, cells: up, why };
  };
  const cell = (b, [key, , kind]) => {
    let colors = {}; try { colors = JSON.parse(b.cell_colors || '{}'); } catch (e) { colors = {}; }
    const hl = colors[key] ? ` hl-${esc(colors[key])}` : '';
    if (kind === 'nurse') return `<td class="hlink hnurse${b.nurse_id ? '' : ' need'}${hl}" data-f="nurse"><a href="${b.nurse_id ? `/nurses/${b.nurse_id}` : `/bookings/${b.id}#nurse`}" title="${b.nurse_id ? `Open ${esc(b.nurse_name)}'s page` : 'Assign a nurse'}">${b.nurse_id ? esc(b.nurse_name) : 'Needs nurse'}</a></td>`;
    if (key === 'client_name') return `<td class="hlink${hl}" data-f="client_name"><a href="/bookings/${b.id}" title="Open ${esc(b.client_name)}'s job">${esc(b.client_name)}</a></td>`;
    if (key === 'law_firm') {
      // Purple on the attorney cell also covers what the firm still owes that has no column of its own: the letters.
      const owes = [MISSING.includes(b.demand_status) && 'demand letter', MISSING.includes(b.response_status) && 'response letter'].filter(Boolean);
      return `<td class="hlink${b.law_firm ? '' : ' blank'}${hl}" data-f="law_firm"><a href="${b.firm_id ? `/firms/${b.firm_id}` : `/bookings/${b.id}`}" title="${owes.length ? `Still missing: ${owes.join(' and ')}. ` : ''}Open ${esc(b.law_firm || 'this firm')}">${esc(b.law_firm || '—')}</a></td>`;
    }
    const v = kind === 'date' ? mmdd(b[key]) : kind === 'time' ? prettyTime(b[key]) : kind === 'num' ? feeNumber(b[key]) || (b[key] || '') : (b[key] || '');
    // Yellow means done. A cell that is still empty is purple (missing) until it is filled in. Language is optional, so blank counts as done.
    const blank = !v && key !== 'language' ? ' blank' : '';
    return `<td class="${kind === 'num' || kind === 'date' || kind === 'time' ? 'r' : ''}${blank}${hl}" data-f="${key}"${kind === 'date' || kind === 'time' ? ` data-s="${esc(b[key] || '')}"` : ''} contenteditable="plaintext-only" spellcheck="false" title="${esc(v)}">${esc(v)}</td>`;
  };
  const fmtRange = (o) => `${Number(o.start_date.slice(5, 7))}/${Number(o.start_date.slice(8, 10))}-${Number(o.end_date.slice(5, 7))}/${Number(o.end_date.slice(8, 10))}`;
  return `<section class="card hourly" id="hourly">
<div class="hhead"><h2>Hourly <span class="muted">${esc(rangeLabel)}</span> <span class="count">${list.filter((b) => !b.cancelled).length} exams</span></h2>
${hgo}
<div class="hpal" title="Click a cell, then a color to highlight it"><span class="muted small">Highlight:</span>${['yellow', 'purple', 'magenta', 'cyan', 'red', 'blue', 'green', 'orange'].map((c) => `<button type="button" class="hsw hl-${c}" data-c="${c}" aria-label="Highlight ${c}"></button>`).join('')}<button type="button" class="hsw clear" data-c="" aria-label="Clear highlight">✕</button><span class="hsaved muted small" aria-live="polite"></span></div></div>
<div class="hscroll"><table class="hsheet"><thead><tr><th class="hrow"></th>${HOURLY_COLS.map((c, i) => `<th class="hsort" data-i="${i + 1}" title="Click to sort">${c[1]}<span class="harr"></span></th>`).join('')}</tr></thead><tbody>
${list.map((b, i) => { const st = rowState(b); return `<tr data-id="${b.id}" class="${st.cls}" data-miss="${st.base ? 1 : 0}" data-cells="${st.cells ? 1 : 0}"><td class="hrow"><a href="/bookings/${b.id}" title="${st.why ? esc(st.why) + '. ' : ''}Open ${esc(b.client_name)}'s job">${i + 1}</a></td>${HOURLY_COLS.map((c) => cell(b, c)).join('')}</tr>`; }).join('')}
${away.map((o) => `<tr class="off"><td class="hrow"></td><td class="r">${mmdd(date)}</td><td></td><td colspan="3">${esc(o.name)} Not Available ${fmtRange(o)}${o.note ? ' · ' + esc(o.note) : ''}</td><td colspan="${HOURLY_COLS.length - 5}">${esc(o.name)} Not Available ${fmtRange(o)}</td></tr>`).join('')}
${!list.length && !away.length ? `<tr><td class="hrow"></td><td colspan="${HOURLY_COLS.length}" class="hempty">No exams ${view === 'day' ? 'on this day' : view === 'month' ? 'this month' : 'in these weeks'}. Pick another day on the calendar.</td></tr>` : ''}
</tbody></table></div>
<p class="muted small"><span class="hkey"><i class="k-y"></i>Yellow = done <i class="k-g"></i>Green cell = needs a nurse <i class="k-p"></i>Purple = something missing (darker cell = what is blank; hover the row number for the list) <i class="k-b"></i>Blue = report and audio in, send the invoice</span> Click a client, attorney or nurse to pop up their page. Click a column heading to sort (click again to reverse). Click any other cell to edit; it saves when you click away or press Enter. Nurse opens the job to assign. Dates as 1207, times as 9:00 AM.</p>
<script>(function(){
  var sh=document.querySelector('.hsheet'),saved=document.querySelector('.hsaved'),cur=null;if(!sh)return;
  // Shades alternate only inside a run of lines with the same color. A line standing alone gets the normal shade.
  function kind(r){var c=r.classList;return c.contains('cx')?'cx':c.contains('off')?'off':c.contains('r-inv')?'inv':c.contains('r-miss')?'miss':'done';}
  function restripe(){var rows=sh.tBodies[0]?sh.tBodies[0].rows:[],prev='',n=0;for(var i=0;i<rows.length;i++){var k=kind(rows[i]);n=k===prev?n+1:0;prev=k;rows[i].classList.toggle('alt',n%2===1);}}
  window.hsRestripe=restripe;restripe();
  function note(t,bad){saved.textContent=t;saved.style.color=bad?'#C5221F':'';if(!bad)setTimeout(function(){if(saved.textContent===t)saved.textContent='';},1800);}
  function post(id,body){return fetch('/bookings/'+id+'/cell',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}).then(function(r){return r.json();});}
  sh.addEventListener('focusin',function(e){var td=e.target.closest('td[data-f]');if(!td)return;if(cur)cur.classList.remove('sel');cur=td;td.classList.add('sel');td.dataset.orig=td.textContent;});
  sh.addEventListener('click',function(e){var td=e.target.closest('td[data-f]');if(td&&td!==cur){if(cur)cur.classList.remove('sel');cur=td;td.classList.add('sel');}});
  sh.addEventListener('keydown',function(e){var td=e.target.closest('td[contenteditable]');if(!td)return;
    if(e.key==='Enter'){e.preventDefault();td.blur();}
    if(e.key==='Escape'){td.textContent=td.dataset.orig||'';td.blur();}});
  sh.addEventListener('focusout',function(e){var td=e.target.closest('td[contenteditable]');if(!td)return;var v=td.textContent.trim();
    if(v===(td.dataset.orig||'').trim())return;
    post(td.parentElement.dataset.id,{field:td.dataset.f,value:v}).then(function(j){
      if(j.ok){td.textContent=j.shown;td.title=j.shown;if(j.cleared)td.className=td.className.split(' ').filter(function(c){return c.indexOf('hl-')!==0;}).join(' ');if(td.dataset.f!=='language')td.classList.toggle('blank',!j.shown);(function(tr){if(tr&&tr.dataset&&tr.dataset.id)tr.classList.toggle('r-miss',tr.dataset.miss==='1'||(tr.dataset.cells==='1'&&!!tr.querySelector('td.blank')));})(td.parentNode);restripe();note('Saved');if(j.reload)location.reload();}
      else{td.textContent=td.dataset.orig||'';note(j.error||'Could not save',true);}
    }).catch(function(){td.textContent=td.dataset.orig||'';note('Could not save',true);});});
  var tb=sh.tBodies[0];
  sh.querySelectorAll('th.hsort').forEach(function(th){th.addEventListener('click',function(){
    var i=+th.dataset.i,dir=th.dataset.dir==='a'?'d':'a';
    sh.querySelectorAll('th.hsort').forEach(function(x){x.dataset.dir='';x.querySelector('.harr').textContent='';});
    th.dataset.dir=dir;th.querySelector('.harr').textContent=dir==='a'?' ▲':' ▼';
    var rows=[].slice.call(tb.querySelectorAll('tr[data-id]')),rest=[].slice.call(tb.querySelectorAll('tr:not([data-id])'));
    function key(r){var c=r.cells[i];return (c.dataset.s||c.textContent).trim().toLowerCase();}
    rows.sort(function(a,b){var x=key(a),y=key(b);if(x===''&&y!=='')return 1;if(y===''&&x!=='')return -1;
      var c=x.localeCompare(y,undefined,{numeric:true});return dir==='a'?c:-c;});
    rows.forEach(function(r,n){tb.appendChild(r);r.cells[0].firstChild.textContent=n+1;});rest.forEach(function(r){tb.appendChild(r);});restripe();
  });});
  document.querySelectorAll('.hsw').forEach(function(b){b.addEventListener('mousedown',function(e){e.preventDefault();});b.addEventListener('click',function(){
    if(!cur){note('Click a cell first',true);return;}
    post(cur.parentElement.dataset.id,{field:cur.dataset.f,color:b.dataset.c}).then(function(j){if(j.ok){cur.className=cur.className.replace(/ ?hl-[a-z]+/g,'');if(b.dataset.c)cur.classList.add('hl-'+b.dataset.c);note('Saved');}else note(j.error||'Could not save',true);});});});
})();</script></section>`;
}

function todayPage({ needNurse, prepCalls, missingDocs, upcoming, urgent, newNotes = [], cal, accounts = '' }, msg) {
  const t = today();
  const urgentRows = urgent.map((b) => {
    const d = daysBetween(t, b.dme_date);
    const when = d <= 0 ? 'Today' : d === 1 ? 'Tomorrow' : 'In 2 days';
    const left = todo(b).filter((x) => x !== 'Needs a nurse');
    return bookingRow(b, ` <span class="pill bad">${when}</span>${left.map((x) => ` <span class="pill warn">${esc(x)}</span>`).join('')}`);
  });
  const prepRows = prepCalls.map((b) => {
    const d = daysBetween(t, b.dme_date);
    const label = d <= 0 ? 'Exam today' : d === 1 ? 'Exam tomorrow' : `Exam in ${d} days`;
    return lineRow(b, ` <span class="pill ${d <= 1 ? 'bad' : 'warn'}">${label}: call client</span>`);
  });
  const docRows = missingDocs.map((b) => {
    const parts = [];
    if (MISSING.includes(b.demand_status)) parts.push('Demand');
    if (MISSING.includes(b.response_status)) parts.push('Response');
    return lineRow(b, ` <span class="pill warn">Chase: ${parts.join(' + ')}</span>`);
  });
  return layout('Today', `
${flash(msg)}
<h1>Today <span class="muted">${esc(prettyDate(t))}</span></h1>
${cal ? calendar(cal) : ''}
${cal ? hourlySheet(cal.date, cal.rows, cal.away || [], cal.view, cal) : ''}
${urgentBoard(urgent)}
${accounts}
${newNotes.length ? `<section class="card notescard"><h2>New messages <span class="badge">${newNotes.length}</span></h2>
${newNotes.slice(0, 8).map(noteRow).join('')}<p><a href="/messages">Open Messages</a></p></section>` : ''}
${wideSection('Needs a nurse', needNurse.map((b) => lineRow(b)), 'Every upcoming job has a nurse.')}
${wideSection('Prep calls due', prepRows, 'No client calls due in the next 2 days.')}
${wideSection('Missing documents', docRows, 'No documents to chase.')}
${wideSection('Next 7 days', upcoming.map((b) => lineRow(b)), 'Nothing booked this week.')}`, { active: 'today', wide: true });
}

// One status per booking, used for the colored chip and the Status filter.
function bookingStatus(b) {
  const t = today();
  if (b.cancelled) return ['Cancelled', 'muted'];
  if (b.dme_date >= t) {
    if (!b.nurse_id) return b.source === 'form' ? ['New request', 'new'] : ['Needs nurse', 'bad'];
    if (MISSING.includes(b.demand_status) || MISSING.includes(b.response_status)) return ['Missing docs', 'warn'];
    return ['Booked', 'info'];
  }
  if (b.marked_complete) return ['Complete', 'ok'];
  if (b.report_received && b.invoice_approved) return ['Invoiced', 'ok'];
  if (b.report_received) return ['Report in', 'ok'];
  return ['Awaiting report', 'warn'];
}

function sheetToolbar(filters, placeholder) {
  return `<div class="sheetbar">
  <input type="search" data-search placeholder="${esc(placeholder)}">
  ${filters.map(([key, label, values]) => `<select data-filter="${key}"><option value="">${label}: all</option>${values.map((v) => `<option>${esc(v)}</option>`).join('')}</select>`).join('')}
  <button type="button" class="btn ghost small" data-clear>Clear</button>
  <span class="muted small" data-count></span>
</div>`;
}

const uniq = (arr) => [...new Set(arr.filter(Boolean))].sort((a, b) => a.localeCompare(b));
// Show money with a $ sign: "700 + 100 ND" -> "$700 + $100 ND". Times like 3:00 and dates are left alone.
const money = (fee) => String(fee || '').replace(/(^|[^\d$:\/.,])(\d{1,3}(?:,\d{3})+|\d{2,6})(?![\d:\/,])/g, '$1$$$2');
const feeNumber = (fee) => (String(fee || '').match(/\d+/) || [''])[0];

function bookingsSheet(rows) {
  const st = rows.map(bookingStatus);
  const docChip = (label, s) => `<span class="dot ${s === 'Received' ? 'ok' : s === "Won't have it" ? 'muted' : 'warn'}" title="${esc(label)}: ${esc(s)}">${label[0]}</span>`;
  return `<div data-grid class="sheetwrap">
${sheetToolbar([['urgency', 'Urgency', ['Urgent', 'Important', 'Soon'].filter((u) => rows.some((b) => (urgency(b) || [])[0] === u))], ['status', 'Status', uniq(st.map((x) => x[0]))], ['nurse', 'Nurse', uniq(rows.map((b) => b.nurse_name))], ['firm', 'Firm', uniq(rows.map((b) => b.law_firm))], ['state', 'State', uniq(rows.map((b) => b.state))]], 'Search client, firm, nurse, city, notes')}
<div class="sheetscroll"><table class="sheet office"><thead><tr>
<th>Urgency</th><th>Status</th><th>Date of Exam</th><th>Date Rec'd</th><th>Attorney</th><th>Client</th><th>Client Phone #</th><th>Foreign Language</th><th data-num>How much</th>
<th>Nurse Assigned</th><th>Contact</th><th>Email</th><th>Where</th><th>What Time</th><th>Doctor</th><th>Notes</th><th>Missing info</th>
<th class="ctr">Cancelled</th><th class="ctr">Invoice Approved</th><th class="ctr">Report &amp; Audio Received</th><th>Invoice</th><th class="ctr">Folder Sent</th><th class="ctr">Marked Complete</th><th class="ctr">Nurse Paid</th>
</tr></thead><tbody>
${rows.map((b, i) => { const u = urgency(b); const tick = (v) => `<td class="ctr" data-v="${v ? 1 : 0}">${v ? '<span class="tick">✓</span>' : ''}</td>`;
  const missing = b.missing_info || [MISSING.includes(b.demand_status) ? 'Demand' : '', MISSING.includes(b.response_status) ? 'Response' : ''].filter(Boolean).join(', ');
  return `<tr data-href="/bookings/${b.id}" data-urgency="${u ? u[0] : ''}" data-status="${esc(st[i][0])}" data-nurse="${esc(b.nurse_name || '')}" data-firm="${esc(b.law_firm || '')}" data-state="${esc(b.state)}" class="${b.cancelled ? 'is-cx' : ''}${u && u[1] === 'urgent' ? ' is-urgent' : ''}">
<td data-v="${u ? u[2] : 9999}">${u ? `<span class="chip ${u[1]}">${u[0]}</span>` : ''}</td>
<td data-v="${esc(st[i][0])}"><span class="chip ${st[i][1]}">${esc(st[i][0])}</span></td>
<td data-v="${esc(b.dme_date)}" class="nowrap">${esc(shortDate(b.dme_date))}</td>
<td data-v="${esc(b.date_received || '')}" class="nowrap muted">${esc(b.date_received ? shortDate(b.date_received) : '')}</td>
<td class="nowrap">${esc(b.law_firm || '')}</td>
<td class="strong clipw" title="${esc(b.client_name)}">${esc(b.client_name)}</td>
<td class="clipw" title="${esc(b.client_phone || '')}">${esc(b.client_phone || '')}</td>
<td>${b.language && !/^english/i.test(b.language) ? `<span class="chip lang" title="${esc(b.language)}">${esc(b.language.length > 18 ? b.language.slice(0, 18) + '…' : b.language)}</span>` : esc(b.language || '')}</td>
<td data-v="${esc(feeNumber(b.fee))}" class="nowrap">${esc(money(b.fee))}</td>
<td class="nowrap">${b.nurse_name ? esc(b.nurse_name) : (b.cancelled ? '' : '<span class="chip bad">None</span>')}</td>
<td class="nowrap">${esc(b.requested_by || '')}</td>
<td class="clipw" title="${esc(b.requested_email || '')}">${esc(b.requested_email || '')}</td>
<td class="nowrap">${esc([b.city, b.state].filter(Boolean).join(', '))}</td>
<td data-v="${esc(b.dme_time || '')}" class="nowrap">${esc(prettyTime(b.dme_time))}</td>
<td class="nowrap">${esc(b.doctor || '')}</td>
<td class="clip" title="${esc(b.notes || '')}">${esc((b.notes || '').replace(/\s+/g, ' '))}</td>
<td class="clip" title="${esc(missing)}">${missing ? `<span class="miss">${esc(missing)}</span>` : ''}</td>
${tick(b.cancelled)}${tick(b.invoice_approved)}${tick(b.report_received)}
<td class="nowrap">${esc(showInv(b))}</td>
${tick(b.folder_sent)}${tick(b.marked_complete)}${tick(b.nurse_paid)}
</tr>`; }).join('')}
</tbody></table></div></div>`;
}

function shortDate(ymd) {
  if (!ymd) return '';
  const d = new Date(ymd + 'T12:00:00Z');
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' }) + (ymd.slice(0, 4) !== today().slice(0, 4) ? ` ${ymd.slice(0, 4)}` : '');
}

function bookingsPage(rows, show, msg, date = '') {
  const tab = (key, label) => `<a href="/bookings?show=${key}" class="${show === key ? 'on' : ''}">${label}</a>`;
  return layout('Jobs', `
${flash(msg)}
<div class="head"><h1>Jobs</h1><div><a class="btn ghost small" href="/import/bookings">Paste from spreadsheet</a> <a class="btn ghost small" href="/export/bookings.csv">Download CSV</a> <a class="btn small" href="/bookings/new">+ New job</a></div></div>
${date ? `<div class="dayhead"><a class="btn ghost small" href="/bookings?date=${addDays(date, -1)}">‹</a><h2>${esc(prettyDate(date))}</h2><a class="btn ghost small" href="/bookings?date=${addDays(date, 1)}">›</a><a class="btn ghost small" href="/?m=${date.slice(0, 7)}#calendar">Back to calendar</a></div>`
  : `<div class="tabs">${tab('upcoming', 'Upcoming')}${tab('past', 'Past')}${tab('all', 'All')}</div>`}
${rows.length ? `<section class="card sheetcard desktop-only">${bookingsSheet(rows)}</section>` : ''}
<section class="card${rows.length ? ' mobile-only' : ''}">${rows.length ? rows.map((b) => bookingRow(b, b.cancelled ? ' <span class="pill muted">Cancelled</span>' : '')).join('') : '<p class="muted">No jobs here yet.</p>'}</section>
<p class="muted small desktop-only">Click a column name to sort. Click a row to open the job.</p>`, { active: 'bookings', wide: true });
}

function opt(value, current, label = value) {
  return `<option value="${esc(value)}"${String(value) === String(current ?? '') ? ' selected' : ''}>${esc(label)}</option>`;
}

function bookingForm(b = {}, { docs = [], firmLogin = null } = {}) {
  const L = LISTS();
  const FP = fees.parts(b);
  const dl = (id, list) => `<datalist id="${id}">${[...new Set(list.filter(Boolean))].map((x) => `<option value="${esc(x)}">`).join('')}</datalist>`;
  // Client details are typed fresh every time: no saved list, and the browser is asked not to offer its own.
  const NOFILL = 'autocomplete="off" autocorrect="off" autocapitalize="words" spellcheck="false" data-form-type="other" data-lpignore="true" data-1p-ignore';
  const docSel = (name) => `<select name="${name}">${DOC_STATUSES.map((s) => opt(s, b[name] || "Don't have it")).join('')}</select>`;
  // Drop a letter straight onto its box. On a saved job it uploads right away; on a new job it is saved with the booking.
  const letterDrop = (kind, label) => `<label class="ldrop" data-kind="${kind}"${b.id ? ` data-url="/bookings/${b.id}/docs"` : ''}>
      <input type="file" ${b.id ? 'multiple' : `name="${kind}_file"`} hidden accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.heic,.tif,.tiff,.txt">
      <strong>Drop the ${label} here</strong><span>or click to choose a file</span>
      <span class="ldfiles">${docs.filter((d) => d.kind === kind).map((d) => `<a class="ldfile" href="/docs/${d.id}?view=1" target="_blank" rel="noopener" onclick="event.stopPropagation()">✓ ${esc(d.filename)}</a>`).join('')}</span>
      <span class="ldstat" aria-live="polite"></span></label>`;
  return `
<div class="form">
  <fieldset><legend>Exam</legend>
    <label>DME date *<input type="date" name="dme_date" value="${esc(b.dme_date)}" required></label>
    <label>DME time<input type="time" name="dme_time" value="${esc(b.dme_time)}"></label>
    <label>Doctor<input name="doctor" value="${esc(b.doctor)}" list="doctorlist" autocomplete="off" placeholder="Start typing, past doctors appear"></label>
    <datalist id="doctorlist">${DOCTORS().map((d) => `<option value="${esc(d)}">`).join('')}</datalist>
    <label>Type of exam<input name="exam_type" value="${esc(b.exam_type)}" list="examtypes" placeholder="Orthopedic, neurological…"></label>
    <datalist id="examtypes"><option>Orthopedic</option><option>Neurological</option><option>Chiropractic</option><option>Psychological</option><option>Neuropsychological</option><option>Pain management</option><option>Internal medicine</option><option>Dental</option><option>Vocational</option></datalist>
    <label class="wide">Location address<input name="address" value="${esc(b.address)}" placeholder="Start typing the street address"></label>
    <label>City<input name="city" value="${esc(b.city)}"></label>
    <label>State *<select name="state" required>${opt('', b.state, 'Choose')}${STATES.map((s) => opt(s, b.state, STATE_NAMES[s])).join('')}</select></label>
    <label>ZIP code<input name="zip" value="${esc(b.zip)}" inputmode="numeric" maxlength="10"></label>
  </fieldset>
  <fieldset><legend>Client</legend>
    <label>Client first name *<input name="client_first" value="${esc(nameParts(b)[0])}" required ${NOFILL}></label>
    <label>Client last name *<input name="client_last" value="${esc(nameParts(b)[1])}" required ${NOFILL}></label>
    <label>Client phone${!b.id || b.client_phone ? ' *' : ''}<input type="tel" name="client_phone" value="${esc(b.client_phone)}" ${!b.id || b.client_phone ? 'required' : ''} ${NOFILL}></label>
    <label>Language / interpreter<input name="language" value="${esc(b.language)}" placeholder="Spanish, needs Spanish-speaking nurse"></label>
  </fieldset>
  <fieldset><legend>Law firm</legend>
    <label>Law firm<input name="law_firm" value="${esc(b.law_firm)}" list="firmlist" autocomplete="off" placeholder="Start typing, past firms appear"></label>
    ${nameBoxes('requested_by', 'Requested by:', b, { firstAttrs: 'list="reqlist" autocomplete="off" placeholder="Attorney or paralegal"', lastAttrs: 'autocomplete="off"' })}
    ${nameBoxes('attorney_name', 'Attorney', b, { firstAttrs: 'list="attylist" autocomplete="off"', lastAttrs: 'autocomplete="off"' })}
    <label>Requester email<input type="email" name="requested_email" value="${esc(b.requested_email)}" list="reqemaillist" autocomplete="off"></label>
    ${dl('firmlist', L.firms)}${dl('attylist', L.attorneys)}${dl('reqlist', L.requesters.map((r) => r.name))}${dl('reqemaillist', L.requesters.map((r) => r.email))}
    <script type="application/json" id="reqdata">${JSON.stringify(L.requesters).replace(/</g, '\\u003c')}</script>
    ${firmLogin ? '<p class="muted small wide loginnote">✓ This contact already has a Nutris account. They can see this exam and book future ones there.</p>'
      : '<label class="check wide"><input type="checkbox" name="make_login" value="1"> Create a Nutris account for this contact and email them their login, so they can follow this exam and book future ones themselves</label>'}
    <label>Requester mobile${b.requested_sms_at ? ' <span class="pill ok">Agreed to texts</span>' : ''}<input type="tel" name="requested_phone" value="${esc(b.requested_phone)}"></label>
    <label>Date received<input type="date" name="date_received" value="${esc(b.date_received)}"></label>
  </fieldset>
  <fieldset><legend>Documents</legend>
    <div class="ldcol"><label>Demand letter${docSel('demand_status')}</label>${letterDrop('demand', 'demand letter')}</div>
    <div class="ldcol"><label>Response letter${docSel('response_status')}</label>${letterDrop('response', 'response letter')}</div>
    <label class="wide">Missing info<input name="missing_info" value="${esc(b.missing_info)}" placeholder="What the firm still owes us"></label>
  </fieldset>
  <fieldset><legend>Billing</legend>
    <label>Fee ($)<input name="fee" value="${esc(FP.base || (b.fee && !/[0-9]/.test(b.fee) ? b.fee : ''))}" inputmode="decimal" placeholder="Fills in from the ZIP code" data-saved="${b.id ? '1' : ''}"></label>
    <div class="wide feehint" id="feehint" hidden></div>
    ${b.fee && /[a-z]/i.test(String(b.fee).replace(/[+]\s*[0-9.]+\s*[^+]*/g, '')) ? `<p class="wide muted small feeold">Fee note as it was typed before: ${esc(b.fee)}</p>` : ''}
    <div class="wide extras"><input type="hidden" name="extras_form" value="1"><span class="xlbl">Extra fees <span class="muted small">(optional: what it is for, and the amount)</span></span>
      ${Array.from({ length: Math.min(6, Math.max(3, FP.extras.length + 1)) }, (_, i) => `<div class="xfee"><input name="extra_name_${i}" value="${esc((FP.extras[i] || {}).name || '')}" list="extralist" placeholder="What for" autocomplete="off"><input name="extra_amount_${i}" value="${FP.extras[i] ? esc(FP.extras[i].amount) : ''}" inputmode="decimal" placeholder="$ amount" autocomplete="off"></div>`).join('')}
      <datalist id="extralist">${EXTRA_NAMES().map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
      <div class="xtotal">Total: <strong id="feetotal">$${FP.total.toLocaleString('en-US')}</strong></div>
    </div>
    <label>Invoice #<input name="invoice_number" value="${esc(showInv(b))}" placeholder="${b.id ? esc(b.id) : ''}"></label>
    <label class="check"><input type="checkbox" name="invoice_approved" value="1"${b.invoice_approved ? ' checked' : ''}> Invoice approved</label>
    <label class="check"><input type="checkbox" name="folder_sent" value="1"${b.folder_sent ? ' checked' : ''}> Folder sent</label>
    <label class="check"><input type="checkbox" name="marked_complete" value="1"${b.marked_complete ? ' checked' : ''}> Marked complete</label>
    <label class="check"><input type="checkbox" name="nurse_paid" value="1"${b.nurse_paid ? ' checked' : ''}> Nurse paid</label>
  </fieldset>
  <fieldset><legend>Status</legend>
    <label class="check"><input type="checkbox" name="client_called" value="1"${b.client_called ? ' checked' : ''}> Nurse called client</label>
    <label class="check"><input type="checkbox" name="report_received" value="1"${b.report_received ? ' checked' : ''}> Report &amp; audio received</label>
    <label class="check"><input type="checkbox" name="summary_sent" value="1"${b.summary_sent ? ' checked' : ''}> Summary sent to firm</label>
    <label class="check"><input type="checkbox" name="cancelled" value="1"${b.cancelled ? ' checked' : ''}> Cancelled</label>
    <label class="wide">Instructions for the nurse (she sees this)<textarea name="nurse_notes" rows="3" placeholder="Meeting spot, attorney to call if issues, interpreter details">${esc(b.nurse_notes)}</textarea></label>
    <label class="wide">Office notes (nurses never see these)<textarea name="notes" rows="3">${esc(b.notes)}</textarea></label>
  </fieldset>
</div>
<script>(function(){
  [].forEach.call(document.querySelectorAll('.ldrop'),function(z){
    var inp=z.querySelector('input[type=file]'),stat=z.querySelector('.ldstat'),sel=z.parentNode.querySelector('select'),list=z.querySelector('.ldfiles');
    function held(f){stat.className='ldstat';stat.textContent='✓ '+f.name+' will be saved with the job';if(sel)sel.value='Received';z.classList.add('has');}
    function upload(files){files=[].slice.call(files);
      (function next(){if(!files.length)return;var f=files.shift();stat.className='ldstat';stat.textContent='Uploading '+f.name+'…';
        var fd=new FormData();fd.append('kind',z.dataset.kind);fd.append('file',f,f.name);
        fetch(z.dataset.url,{method:'POST',body:fd}).then(function(r){var ok=r.ok&&decodeURIComponent(r.url).indexOf(' uploaded.')>=0;
          if(ok){var d=document.createElement('div');d.className='ldfile';d.textContent='✓ '+f.name;list.appendChild(d);if(sel)sel.value='Received';z.classList.add('has');stat.textContent='Uploaded. It is saved under Files.';}
          else{stat.className='ldstat bad';stat.textContent='Could not add '+f.name+'. Use a PDF, Word file or image.';}
          next();}).catch(function(){stat.className='ldstat bad';stat.textContent='Upload failed. Check the connection and try again.';});})();}
    function got(files){if(!files||!files.length)return;
      if(z.dataset.url){upload(files);return;}
      try{var dt=new DataTransfer();dt.items.add(files[0]);inp.files=dt.files;held(files[0]);}catch(e){stat.className='ldstat bad';stat.textContent='Click here to choose the file instead.';}}
    inp.addEventListener('change',function(){if(!this.files.length)return;if(z.dataset.url){upload(this.files);this.value='';}else held(this.files[0]);});
    z.addEventListener('dragover',function(e){e.preventDefault();e.stopPropagation();z.classList.add('over');});
    z.addEventListener('dragleave',function(){z.classList.remove('over');});
    z.addEventListener('drop',function(e){e.preventDefault();e.stopPropagation();z.classList.remove('over');document.body.classList.remove('dragging');got(e.dataTransfer.files);});
  });
})();</script>`;
}

function newBookingPage() {
  return layout('New job', `
<h1>New job</h1>
<form method="post" action="/bookings" class="card" enctype="multipart/form-data">${bookingForm()}<button class="btn">Save job</button></form>`, { active: 'bookings' });
}

function textMessage(b, nurse) {
  const first = (nurse.name || '').split(' ')[0];
  return `Hi ${first}, Nutris has a DME on ${prettyDate(b.dme_date)}${b.dme_time ? ' at ' + prettyTime(b.dme_time) : ''} in ${b.city ? b.city + ', ' : ''}${b.state}. Are you available? Reply YES or NO.`;
}

const KIND = { demand: 'Demand letter', response: 'Response letter', summary: 'Nurse summary', audio: 'Audio recording', other: 'Other', invoice: 'Invoice (office only)' };

function docsCard(b, docs) {
  const missing = [];
  if (MISSING.includes(b.demand_status)) missing.push('demand letter');
  if (MISSING.includes(b.response_status)) missing.push('response or objection letter');
  const list = docs.map((d) => `<div class="doc"><span class="pill">${esc(KIND[d.kind] || 'Other')}</span> <a href="/docs/${d.id}">${esc(d.filename)}</a> <span class="muted">${d.size >= 1048576 ? (d.size / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(d.size / 1024)) + ' KB'}${d.uploaded_by === 'firm' ? ' · sent by the firm' : d.uploaded_by === 'nurse' ? ' · uploaded by the nurse' : ''}</span></div>`).join('');
  let chase = '';
  if (missing.length) {
    const subject = `Documents needed: ${b.client_name}, DME ${prettyDate(b.dme_date)}`;
    const body = `Hello${b.requested_by ? ' ' + b.requested_by.split(' ')[0] : ''},\n\nFor ${b.client_name}'s defense medical exam on ${prettyDate(b.dme_date)}${b.dme_time ? ' at ' + prettyTime(b.dme_time) : ''}, we still need the ${missing.join(' and the ')}.${addDocsLink(b) ? `\n\nClick here to add the documents straight to this exam (no sign-in needed):\n${addDocsLink(b)}\n\nOr reply to this email with the file attached.` : '\n\nYou can reply to this email with the file attached.'}\n\nThank you for choosing Nutris\n1-833-WE-DO-DME’s`;
    chase = b.requested_email
      ? `<p><a class="btn ghost small" href="${esc(gmailCompose(b.requested_email, subject, body))}" target="_blank" rel="noopener">Email a reminder for the ${esc(missing.join(' and '))}</a></p>`
      : '<p class="muted">Add the requester\'s email under Details to send a reminder in one tap.</p>';
  }
  return `<section class="card" id="docs"><h2>Documents</h2>
<p>Demand ${docPill(b.demand_status)} &nbsp; Response ${docPill(b.response_status)}</p>
${list || '<p class="muted">No files uploaded yet.</p>'}
${chase}
<form method="post" action="/bookings/${b.id}/docs" enctype="multipart/form-data" class="upload">
  <select name="kind">${Object.entries(KIND).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
  <input type="file" name="file" required>
  <button class="btn ghost small">Upload</button>
</form><p class="muted small">Letters, the nurse's summary, the exam audio, or anything else. Up to 150 MB per file.</p></section>`;
}

function notesCard(b, notes) {
  const one = (party, id, title, empty, who, canSend, hint) => {
    const list = notes.filter((x) => (x.party || 'nurse') === party);
    return `<section class="card" id="${id}"><h2>${title} <span class="count">${list.length}</span></h2>
${list.length ? `<div class="thread">${list.map((x) => `<div class="note ${x.author === 'office' ? 'mine' : 'theirs'}">
  <div class="nmeta">${x.author === 'office' ? 'Office' : esc(who(x))} · ${esc(prettyStamp(x.created_at))}${x.author === 'office' ? (x.seen_at ? ' · Seen' : ' · Not opened yet') : ''}</div>
  <div class="nbody">${esc(x.body).replace(/\n/g, '<br>')}</div></div>`).join('')}</div>` : `<p class="muted">${empty}</p>`}
${canSend ? `<form method="post" action="/bookings/${b.id}/note" class="noteform"><input type="hidden" name="to" value="${party}"><textarea name="body" rows="2" maxlength="4000" required placeholder="${hint}"></textarea><button class="btn small">Send message</button></form>` : ''}
</section>`;
  };
  return one('nurse', 'notes', 'Messages with the nurse', b.nurse_id ? 'No messages yet.' : 'Assign a nurse to message her here.', (x) => x.nurse_name || 'Nurse', !!b.nurse_id, 'Message the nurse. It shows in the nurse app, and an email says a message is waiting.')
    + one('firm', 'firmmsgs', 'Messages with the law firm', 'No messages yet.', () => b.law_firm || 'Law firm', true, 'Message the law firm. It shows in their Nutris account, and an email says a message is waiting.');
}


// Office: the "Ask nurses first" box inside a job's Nurse tab (loaded on its own so the job page opens fast).
function askPanel(b, r, asked, base) {
  const WORD = { asked: ['Waiting for an answer', 'warn'], yes: ['Said YES, assigned', 'ok'], no: ['Said no', 'bad'], filled: ['Told it was covered', 'muted'], stopped: ['Asking stopped', 'muted'] };
  const waiting = asked.filter((o) => o.status === 'asked').length;
  const sms = (n, o) => {
    const tel = String(n.phone || '').replace(/[^0-9]/g, ''); if (tel.length < 10 || !o) return '';
    const text = `Hi ${String(n.name).split(' ')[0]}, it's Nutris. Can you take an exam on ${prettyDate(b.dme_date)}${b.dme_time ? ' at ' + prettyTime(b.dme_time) : ''}${b.city ? ' in ' + b.city : ''}? Details and Yes/No here: ${base}/o/${o.token}`;
    return ` <a class="btn ghost small" href="sms:+1${tel.slice(-10)}?&body=${encodeURIComponent(text)}">Text her the link</a>`;
  };
  const status = asked.length ? `<div class="askstatus"><strong>Asked so far</strong>${asked.map((o) => {
    const n = r.nurses.find((x) => x.id === o.nurse_id) || { name: o.name };
    return `<div class="askline"><span class="chip ${WORD[o.status] ? WORD[o.status][1] : 'muted'}">${WORD[o.status] ? WORD[o.status][0] : esc(o.status)}</span> <strong>${esc(o.name)}</strong> <span class="muted small">asked ${esc(prettyStamp(o.asked_at))}${o.answered_at ? ' · answered ' + esc(prettyStamp(o.answered_at)) : ''}${o.reason ? ' · “' + esc(o.reason) + '”' : ''}</span>${o.status === 'asked' ? sms(n, o) : ''}</div>`;
  }).join('')}${waiting ? `<form method="post" action="/bookings/${b.id}/ask-stop" class="inline" onsubmit="return confirm('Stop asking? The nurses still waiting will be told it is no longer needed.')"><button class="btn ghost small">Stop asking</button></form>` : ''}</div>` : '';
  const rows = r.nurses.map((n) => {
    const open = n.offer && n.offer.status === 'asked';
    const reach = n.inApp && n.email ? ['Nurse app + email', 'ok'] : n.email ? ['Email', 'ok'] : n.phone ? ['No email: you text her the link', 'warn'] : ['No email or phone', 'bad'];
    const cannot = !n.email && !n.inApp && !n.phone;
    return `<label class="askrow lv${n.level}${open ? ' asked' : ''}"><input type="checkbox" name="n_${n.id}" value="1" data-ok="${n.level < 3 && !cannot && !open ? 1 : 0}"${cannot || open ? ' disabled' : ''}>
<span class="askwho"><strong>${esc(n.name)}</strong> <span class="muted small">${esc([n.city, n.zip].filter(Boolean).join(' '))}</span>
${n.miles != null ? `<span class="chip info">${Math.max(1, Math.round(n.miles))} mi</span>` : '<span class="chip muted">distance unknown</span>'}
${n.flags.length ? n.flags.map((f) => `<span class="chip ${f.level === 3 ? 'bad' : f.level === 2 ? 'warn' : 'muted'}">${esc(f.text)}</span>`).join(' ') : '<span class="chip ok">Free that day</span>'}
<span class="muted small">${n.month_count} this month${n.weekly_promise ? ` of ${n.weekly_promise} promised` : ''}${n.owed ? ' · owed work' : ''} · <span class="reach ${reach[1]}">${reach[0]}</span>${open ? ' · already asked' : n.offer && n.offer.status === 'no' ? ' · said no' : ''}</span></span></label>`;
  }).join('');
  return `<section class="askbox"><h3>Ask nurses first <span class="muted small">closest and free at the top</span></h3>
${!r.mapsOn ? '<p class="flash bad">Distances need the Google key (GOOGLE_MAPS_KEY). Without it this list is in priority order only.</p>' : !r.located ? '<p class="flash bad">This job has no ZIP code or address the map can find, so distances are missing. Add the exam address on the Exam details tab.</p>' : ''}
${!b.dme_time ? '<p class="flash bad">This job has no exam time yet, so schedule clashes cannot be checked.</p>' : ''}
${status}
${rows ? `<form method="post" action="/bookings/${b.id}/ask">
<div class="askpick"><button type="button" class="btn ghost small" data-pick="3">Tick the closest 3</button><button type="button" class="btn ghost small" data-pick="5">Closest 5</button><button type="button" class="btn ghost small" data-pick="0">Clear</button></div>
<div class="askrows">${rows}</div>
<textarea name="note" rows="2" maxlength="500" placeholder="Optional note to the nurses, for example parking, interpreter needed, expect a long exam"></textarea>
<button class="btn">Ask the ticked nurses</button>
<p class="muted small">Each nurse gets an email from the office address with the date, time, address, distance, doctor, exam type and language, and a Yes / No button. It also shows in her Nutris account. She does not see the client's name or phone until she takes the job. The first nurse to say yes is assigned automatically and the others are told it is covered. Schedule checks assume an exam holds a nurse about ${Math.round(120 / 60)} hours and driving at about 30 mph.</p></form>` : `<p class="muted">No active nurses in ${esc(b.state)} yet.</p>`}</section>`;
}

// One sheet to fill in every nurse's home ZIP, city, phone and email.
function nurseContactsPage(rows, states, st, msg) {
  const missing = (k) => rows.filter((n) => !n[k]).length;
  return layout('Nurse ZIPs and emails', `
${flash(msg)}
<div class="head"><h1>Nurse ZIPs and emails <span class="muted">${rows.length}</span></h1><a class="btn ghost small" href="/nurses">Back to Nurses</a></div>
<section class="card"><p>The app needs each nurse's <strong>home ZIP code</strong> to work out who is closest to an exam, and her <strong>email</strong> to ask if she can take a job. Fill in what you know and press Save at the bottom. Blank boxes are fine.</p>
<p class="muted small">Missing in this list: ZIP ${missing('zip')} · email ${missing('email')} · phone ${missing('phone')}</p>
<p class="ncstates">${[['', 'All states']].concat(states.map((x) => [x.state, `${x.state} (${x.c})`])).map(([v, l]) => `<a class="btn ${v === st ? '' : 'ghost'} small" href="/nurses/contacts${v ? '?state=' + v : ''}">${l}</a>`).join(' ')}</p></section>
<form method="post" action="/nurses/contacts"><input type="hidden" name="state" value="${esc(st)}">
<section class="card sheetcard"><div class="sheetscroll"><table class="sheet nctable"><thead><tr><th>Nurse</th><th>State</th><th>Home ZIP</th><th>Home city</th><th>Mobile</th><th>Email</th><th>App</th></tr></thead><tbody>
${rows.map((n) => `<tr><td><a href="/nurses/${n.id}">${esc(n.name)}</a></td><td>${esc(n.state)}</td>
<td><input name="zip_${n.id}" value="${esc(n.zip || '')}" inputmode="numeric" maxlength="5" size="6" autocomplete="off" class="${n.zip ? '' : 'need'}"></td>
<td><input name="city_${n.id}" value="${esc(n.city || '')}" autocomplete="off"></td>
<td><input name="phone_${n.id}" value="${esc(n.phone || '')}" type="tel" autocomplete="off"></td>
<td><input name="email_${n.id}" value="${esc(n.email || '')}" type="email" autocomplete="off" class="${n.email ? '' : 'need'}"></td>
<td>${n.in_app ? '<span class="chip ok">Has login</span>' : '<span class="chip muted">No login</span>'}</td></tr>`).join('')}
</tbody></table></div></section>
<div class="jsave"><button class="btn">Save all</button></div></form>`, { active: 'nurses' });
}

// ---------- What's still needed + reminders ----------
// Works out what a booking is missing, and who can supply it.
function bookingNeeds(b, docs = []) {
  const has = (k) => docs.some((d) => d.kind === k);
  const past = b.dme_date < today();
  const items = [];
  const add = (who, label, done) => items.push({ who, label, done: !!done });
  add('firm', 'Demand letter / exam notice', !MISSING.includes(b.demand_status) || has('demand'));
  add('firm', 'Response / objection letter', !MISSING.includes(b.response_status) || has('response'));
  add('firm', 'Client phone number', b.client_phone);
  add('firm', 'Client email', b.client_email);
  add('firm', 'Exam address', b.address && b.city);
  add('firm', 'Exam time', b.dme_time);
  add('firm', 'Doctor', b.doctor);
  add('office', 'Nurse assigned', b.nurse_id);
  if (b.nurse_id) add('nurse', 'Prep call with the client', b.client_called);
  if (past && b.nurse_id) add('nurse', 'Nurse summary', b.report_received || has('summary'));
  if (past && b.nurse_id) add('nurse', 'Exam audio', b.report_received || has('audio'));
  return items;
}

function reminderText(who, b, nurse, items) {
  const when = `${prettyDate(b.dme_date)}${b.dme_time ? ' at ' + prettyTime(b.dme_time) : ''}`;
  const where = [b.address, b.city, [b.state, b.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  const list = items.filter((i) => i.who === who && !i.done).map((i) => `- ${i.label}`).join('\n');
  const sign = who === 'nurse' ? `\n\nThank you,\nNutris\n1-833-WE-DO-DME’s · ${OFFICE_EMAIL}` : `\n\nThank you for choosing Nutris\n1-833-WE-DO-DME’s · ${OFFICE_EMAIL}`;
  const owesLetters = MISSING.includes(b.demand_status) || MISSING.includes(b.response_status);
  if (who === 'firm') {
    const first = String(b.requested_by || '').split(' ')[0];
    return { subject: `Still needed for ${b.client_name}'s DME on ${prettyDate(b.dme_date)}`,
      email: `Hello${first ? ' ' + first : ''},\n\nFor ${b.client_name}'s defense medical exam on ${when}${where ? ` (${where})` : ''}, we still need:\n${list || '- (nothing listed)'}${owesLetters && addDocsLink(b) ? `\n\nAdd the letters straight to this exam, no sign-in needed:\n${addDocsLink(b)}\n\nOr reply to this email with anything attached.` : '\n\nYou can reply to this email with anything attached.'}${sign}`,
      text: `Nutris: for ${b.client_name}'s DME ${prettyDate(b.dme_date)}, we still need: ${items.filter((i) => i.who === 'firm' && !i.done).map((i) => i.label.toLowerCase()).join(', ') || 'nothing'}. Reply or email ${OFFICE_EMAIL}.` };
  }
  if (who === 'nurse') {
    return { subject: `Nutris: ${b.client_name}, ${prettyDate(b.dme_date)}`,
      email: `Hi ${String(nurse ? nurse.name : '').split(' ')[0] || 'there'},\n\nFor ${b.client_name}'s exam on ${when}${where ? ` at ${where}` : ''}, please take care of:\n${list || '- (nothing listed)'}\n\nYou can do this in the Nutris app under My exams.${sign}`,
      text: `Nutris: ${b.client_name} ${when}. Still needed: ${items.filter((i) => i.who === 'nurse' && !i.done).map((i) => i.label.toLowerCase()).join(', ') || 'nothing'}. Open the Nutris app to update.` };
  }
  return { subject: `Your medical exam on ${prettyDate(b.dme_date)}`,
    email: `Hello ${String(b.client_name || '').split(' ')[0]},\n\nThis is Nutris Legal Nurse Consultants. A Nutris nurse will be with you at your medical exam on ${when}${where ? ` at ${where}` : ''}${b.doctor ? ` with ${b.doctor}` : ''}.${nurse ? ` Your nurse is ${nurse.name.split(' ')[0]}, and she will call you before the exam.` : ' Your nurse will call you before the exam.'}\n\nPlease reply or call us if anything changes.${sign}`,
    text: `Nutris: a nurse will be with you at your medical exam ${when}${where ? ` at ${where}` : ''}. ${nurse ? nurse.name.split(' ')[0] + ' will call you before.' : 'Your nurse will call you before.'} Questions: 1-833-933-6363.` };
}

function needsCard(b, nurse, docs, history = []) {
  const items = bookingNeeds(b, docs);
  const open = items.filter((i) => !i.done);
  const WHO = { firm: 'Law firm', nurse: 'Nurse', office: 'Nutris office' };
  const contact = {
    firm: { email: b.requested_email, phone: b.requested_sms_at ? b.requested_phone : '', rawPhone: b.requested_phone, name: b.law_firm || 'Law firm' },
    nurse: { email: nurse && nurse.email, phone: nurse && nurse.sms_consent_at ? nurse.phone : '', rawPhone: nurse && nurse.phone, name: nurse ? nurse.name : 'No nurse yet' },
    client: { email: b.client_email, phone: b.client_sms_ok ? b.client_phone : '', rawPhone: b.client_phone, name: b.client_name },
  };
  const sender = (who, label) => {
    const c = contact[who];
    if (who === 'nurse' && !nurse) return '';
    const t = reminderText(who, b, nurse, items);
    const canEmail = !!c.email, canText = !!c.phone;
    if (!canEmail && !canText) return `<div class="rsend off"><strong>${label}</strong><span class="muted small">${c.rawPhone ? (who === 'client' ? 'Texting clients is not set up, so there is nothing to send here.' : who === 'nurse' ? 'This nurse has not agreed to texts and has no email on file.' : 'The firm did not tick the text box and gave no email.') : `No email or phone on file for ${esc(c.name)}.`}</span></div>`;
    const count = who === 'client' ? '' : open.filter((i) => i.who === who).length;
    return `<details class="rsend"><summary><span class="rbtn">${label}</span>${count ? `<span class="rcount">${count} missing</span>` : ''}<span class="muted small">${esc(c.name)}</span></summary>
<form method="post" action="/bookings/${b.id}/remind" class="rform">
  <input type="hidden" name="to" value="${who}">
  <div class="rch">${canEmail ? `<label><input type="radio" name="channel" value="email" checked data-ch> Email ${esc(c.email)}</label>` : ''}${canText ? `<label><input type="radio" name="channel" value="text"${canEmail ? '' : ' checked'} data-ch> Text ${esc(c.phone)}</label>` : ''}</div>
  <label class="rsubj">Subject<input name="subject" value="${esc(t.subject)}"></label>
  ${!canText && c.rawPhone ? `<p class="muted small">No text option: ${who === 'client' ? 'texting clients is not set up.' : who === 'nurse' ? 'this nurse has not agreed to texts in her account.' : 'the firm did not tick the text box when booking.'}</p>` : ''}
  <textarea name="email_body" rows="9" class="rbody-email">${esc(t.email)}</textarea>
  <textarea name="text_body" rows="3" class="rbody-text" maxlength="480">${esc(t.text)}</textarea>
  <button class="btn small">Send</button>
</form></details>`;
  };
  const groups = ['firm', 'nurse', 'office'].map((w) => {
    const list = items.filter((i) => i.who === w);
    if (!list.length) return '';
    return `<div class="ngroup"><h3>${WHO[w]}</h3><ul>${list.map((i) => `<li class="${i.done ? 'ok' : 'miss'}"><span>${i.done ? '✓' : '✗'}</span>${esc(i.label)}</li>`).join('')}</ul></div>`;
  }).join('');
  const st = { sent: ['Sent', 'ok'], queued: ['Sending', 'info'], held: ['Saved, not sent yet', 'warn'], failed: ['Failed', 'bad'] };
  const whoName = { firm: 'Law firm', nurse: 'Nurse', client: 'Client' };
  return `<section class="card needs" id="needs"><h2>What's still needed ${open.length ? `<span class="badge">${open.length}</span>` : '<span class="pill ok">All set</span>'}</h2>
<div class="ngrid">${groups}</div>
${b.cancelled ? '' : `<h3 class="rhead">Send a reminder</h3><div class="rsends">${sender('firm', 'Remind law firm')}${sender('nurse', 'Remind nurse')}${sender('client', 'Message client')}</div>`}
${history.length ? `<h3 class="rhead">Sent</h3><ul class="rhist">${history.map((h) => `<li><span class="chip ${(st[h.status] || ['', 'muted'])[1]}">${(st[h.status] || [h.status])[0]}</span> ${h.channel === 'text' ? 'Text' : 'Email'} to ${esc(whoName[h.recipient] || h.recipient || '')} · ${esc(h.to_email)} · <span class="muted small">${esc(prettyStamp(h.created_at))}</span></li>`).join('')}</ul>` : ''}
</section>`;
}

function bookingPage(b, nurse, candidates, msg, docs = [], notes = [], outbox = [], { team = [], items = [], trash = [], firmLogin = null } = {}) {
  const assigned = nurse ? `
<div class="assigned">
  <div><span class="muted">Assigned nurse</span><strong>${esc(nurse.name)}</strong>
  ${nurse.phone ? `<a href="tel:${esc(digits(nurse.phone))}">${esc(nurse.phone)}</a>` : ''}</div>
  <form method="post" action="/bookings/${b.id}/unassign"><button class="btn ghost small">Remove</button></form>
</div>` : '';

  const SHOW = 8;
  const row = (n, i) => {
    const under = n.weekly_promise > 0 && n.month_count < n.weekly_promise;
    const sms = n.phone ? `sms:${digits(n.phone)}?&body=${encodeURIComponent(textMessage(b, n))}` : '';
    return `<div class="cand${n.id === b.nurse_id ? ' picked' : ''}${n.away ? ' away' : ''}" data-s="${esc([n.name, n.city, n.phone, n.email].filter(Boolean).join(' ').toLowerCase())}">
  <div class="rank">${i + 1}</div>
  <div class="info"><strong>${esc(n.name)}</strong>
    <span>Priority ${esc(n.priority)}${n.city ? ' · ' + esc(n.city) : ''} · ${n.month_count} this month${n.weekly_promise ? ` of ${n.weekly_promise} promised` : ''}</span>
    <span class="candmail">${n.email ? `<a href="mailto:${esc(n.email)}">${esc(n.email)}</a>` : 'No email on file'}${n.phone ? ' · ' + esc(n.phone) : ''}</span>
    ${n.away ? `<span class="pill muted">Away ${esc(shortDate(n.away.start_date))} to ${esc(shortDate(n.away.end_date))}${n.away.note ? ' · ' + esc(n.away.note) : ''}</span>` : ''}
    ${under && !n.away ? '<span class="pill warn">Owed appointments</span>' : ''}
    ${n.sameDay && n.sameDay.length ? `<span class="pill info">Already booked that day: ${n.sameDay.map((x) => esc(prettyTime(x.dme_time) || '?') + (x.city ? ' ' + esc(x.city) : '')).join(', ')}</span>` : ''}</div>
  <div class="acts">
    ${sms ? `<a class="btn ghost small" href="${esc(sms)}">Text</a>` : ''}
    ${n.phone ? `<a class="btn ghost small" href="tel:${esc(digits(n.phone))}">Call</a>` : ''}
    <form method="post" action="/bookings/${b.id}/assign"><input type="hidden" name="nurse_id" value="${n.id}"><button class="btn small">Assign</button></form>
  </div></div>`;
  };
  const rows = candidates.map(row);
  const list = rows.length > SHOW
    ? rows.slice(0, SHOW).join('') + `<details class="more"><summary>Show all ${rows.length} ${esc(b.state)} nurses</summary>${rows.slice(SHOW).join('')}</details>`
    : rows.join('');

  const st = bookingStatus(b);
  const firstName = (n) => String(n || '').split(' ')[0];
  const ICON = {
    cancel: '<circle cx="12" cy="12" r="9"/><path d="M8.5 8.5l7 7M15.5 8.5l-7 7"/>', restore: '<path d="M4 12a8 8 0 1 0 2.6-5.9"/><path d="M4 4v5h5"/>', trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
    mail: '<path d="M3 6h18v12H3z"/><path d="m3 7 9 6 9-6"/>',
    nurse: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-7 8-7s8 3 8 7"/>',
    file: '<path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4"/>',
    invoice: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
    print: '<path d="M7 9V3h10v6"/><rect x="3" y="9" width="18" height="8" rx="1"/><path d="M7 14h10v7H7z"/>',
    details: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/>',
    phone: '<path d="M5 3h4l2 5-3 2a12 12 0 0 0 6 6l2-3 5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 3 5a2 2 0 0 1 2-2"/>',
  };
  const ic = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>`;
  const tool = (k, label, attrs) => `<a class="jtool" ${attrs}>${ic(k)}<span>${label}</span></a>`;
  const everyone = [b.requested_email, nurse && nurse.email, b.client_email].filter(Boolean).length;

  // ----- Activity feed: team notes, nurse notes, emails/texts, uploads -----
  const feed = [
    ...team.map((x) => (x.kind === 'event' ? { at: x.created_at, icon: 'event', title: 'Update', meta: 'Recorded automatically', body: x.body } : { at: x.created_at, icon: 'note', title: 'Team note', meta: 'Office only', body: x.body })),
    ...notes.map((x) => {
      const firm = x.party === 'firm';
      const who = firm ? esc(b.law_firm || 'the law firm') : esc(firstName(x.nurse_name) || 'the nurse');
      return x.author === 'office'
        ? { at: x.created_at, icon: 'tonurse', title: `App message to ${who}`, meta: x.seen_at ? 'Seen in the app' : 'Not opened yet · an email says it is waiting', body: x.body }
        : { at: x.created_at, icon: firm ? 'firmmsg' : 'nurse', title: `App message from ${who}`, meta: firm ? 'From the law firm account' : 'From the nurse app', body: x.body };
    }),
    ...outbox.map((x) => ({ at: x.created_at, icon: x.channel === 'text' ? 'text' : 'email',
      title: `${x.channel === 'text' ? 'Text' : 'Email'} to ${{ firm: 'law firm', nurse: 'nurse', client: 'client' }[x.recipient] || esc(x.to_email)}`,
      meta: `${esc(x.to_email)} · ${{ sent: 'Sent', queued: 'Sending', held: 'Saved, not sent', failed: 'Failed' }[x.status] || esc(x.status)}${x.status === 'failed' && x.error ? ': ' + esc(x.error) : ''}${x.kind === 'auto' ? ' · automatic' : ''}`,
      body: x.subject, more: x.body })),
    ...docs.map((d) => ({ at: d.created_at, icon: 'file', title: `${esc(KIND[d.kind] || 'File')} uploaded`, meta: d.uploaded_by === 'nurse' ? 'By the nurse' : d.uploaded_by === 'firm' ? 'By the law firm' : 'By the office', body: d.filename, link: `/docs/${d.id}` })),
  ].sort((a, z) => String(z.at).localeCompare(String(a.at)));
  const FI = { event: '🔔', note: '📝', nurse: '🩺', tonurse: '💬', firmmsg: '🏛️', email: '✉️', text: '📱', file: '📎' };
  const feedHtml = feed.map((x) => `<div class="fi fi-${x.icon}"><span class="fic" aria-hidden="true">${FI[x.icon]}</span><div class="fit">
  <div class="fih"><strong>${x.title}</strong><time>${esc(prettyStamp(x.at))}</time></div><div class="fim">${x.meta}</div>
  ${x.link ? `<a href="${x.link}" class="fib">${esc(x.body)}</a>` : x.more ? `<details class="fib"><summary>${esc(x.body)}</summary><pre>${esc(x.more)}</pre></details>` : `<div class="fib">${esc(x.body).replace(/\n/g, '<br>')}</div>`}</div></div>`).join('');

  // ----- Files tab -----
  const isImg = (d) => /[.](jpe?g|png)$/i.test(d.filename);
  const viewType = (d) => { const e = String(d.filename).split('.').pop().toLowerCase(); return ['jpg', 'jpeg', 'png'].includes(e) ? 'img' : e === 'pdf' || e === 'txt' ? 'doc' : ['mp3', 'm4a', 'wav', 'aac', 'ogg'].includes(e) ? 'audio' : ['mp4', 'mov'].includes(e) ? 'video' : ''; };
  const viewAttrs = (d) => `href="/docs/${d.id}?view=1" data-view="${viewType(d)}" data-name="${esc(d.filename)}" data-dl="/docs/${d.id}"`;
  const gallery = docs.filter(isImg).map((d) => `<a class="jimg" ${viewAttrs(d)}><img src="/docs/${d.id}?view=1" alt="${esc(d.filename)}" loading="lazy"><span>${esc(d.filename)}</span></a>`).join('');
  const fileRows = docs.map((d) => `<tr><td><form method="post" action="/bookings/${b.id}/doc-kind"><input type="hidden" name="doc_id" value="${d.id}"><select name="kind" class="jkind" onchange="this.form.submit()" aria-label="File type">${Object.entries(KIND).map(([k, v]) => `<option value="${k}"${k === d.kind ? ' selected' : ''}>${v}</option>`).join('')}</select></form></td><td class="strong">${viewType(d) ? `<a class="jimglink" ${viewAttrs(d)}>${esc(d.filename)}</a>` : esc(d.filename)}</td>
  <td class="nowrap muted">${d.size >= 1048576 ? (d.size / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round((d.size || 0) / 1024)) + ' KB'}</td>
  <td class="nowrap muted">${d.uploaded_by === 'nurse' ? 'Nurse' : d.uploaded_by === 'firm' ? 'Law firm' : 'Office'} · ${esc(prettyStamp(d.created_at))}</td>
  <td class="nowrap jacts">${viewType(d) ? `<a class="btn small jimglink" ${viewAttrs(d)}>View</a> ` : ''}<a class="btn ghost small" href="/docs/${d.id}">Download</a>
  <form method="post" action="/bookings/${b.id}/doc-delete" onsubmit="return confirm('Delete ${esc(d.filename).replace(/'/g, '')}? You can restore it from Deleted files.')"><input type="hidden" name="doc_id" value="${d.id}"><button class="btn ghost small jdel" aria-label="Delete ${esc(d.filename)}">Delete</button></form></td></tr>`).join('');
  const trashHtml = trash.length ? `<details class="jtrash"><summary>Deleted files (${trash.length})</summary>${trash.map((d) => `<div class="jtrow"><span>${esc(d.filename)} <em class="muted small">${esc(KIND[d.kind] || 'Other')} · deleted ${esc(prettyStamp(d.deleted_at))}</em></span>
  <form method="post" action="/bookings/${b.id}/doc-restore"><input type="hidden" name="doc_id" value="${d.id}"><button class="btn ghost small">Restore</button></form>
  <form method="post" action="/bookings/${b.id}/doc-purge" onsubmit="return confirm('Permanently delete ${esc(d.filename).replace(/'/g, '')}? This cannot be undone.')"><input type="hidden" name="doc_id" value="${d.id}"><button class="btn ghost small jdel">Delete forever</button></form></div>`).join('')}</details>` : '';

  // ----- Invoicing tab -----
  const lineItems = items.length ? items : (fees.defaultLines(b).length ? fees.defaultLines(b) : [{ code: 'DME', name: 'Certified nurse observer: defense medical exam', qty: 1, price: 0 }]);
  const totalNow = lineItems.reduce((n, x) => n + x.qty * x.price, 0);
  const $ = (n) => '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const itemRow = (x, i) => `<tr><td><input name="item_code_${i}" value="${esc(x.code || '')}" placeholder="Code"></td><td><input name="item_name_${i}" value="${esc(x.name || '')}" placeholder="Service or item"></td>
  <td><input name="item_qty_${i}" value="${esc(x.qty ?? 1)}" inputmode="decimal" class="num"></td><td><input name="item_price_${i}" value="${x.price != null ? esc(Number(x.price).toFixed(2)) : ''}" inputmode="decimal" class="num" placeholder="0.00"></td>
  <td class="num lt">${$(x.qty * x.price)}</td><td><button type="button" class="linkbtn rm" aria-label="Remove line">✕</button></td></tr>`;
  const invState = b.paid_at ? ['Paid', 'ok'] : (b.invoice_sent_at || b.invoice_number) ? ['Invoiced', 'info'] : b.dme_date < today() && !b.cancelled ? ['Ready to invoice', 'warn'] : ['Not yet', 'muted'];

  return layout(`#${b.id} ${b.client_name}`, `
${flash(msg)}
<div class="job">
<header class="jobhead">
  <div><div class="jobno">Job #${b.id}${b.invoice_number ? ` · Invoice ${esc(showInv(b))}` : ''}</div>
  <h1>${esc(b.client_name)}</h1>
  <div class="jobsub">${esc(prettyDate(b.dme_date))}${b.dme_time ? ' · ' + esc(prettyTime(b.dme_time)) : ''} · ${esc(b.law_firm || 'No firm')} · ${esc([b.city, b.state].filter(Boolean).join(', '))}</div></div>
  <div class="jobchips">${urgencyChip(b)} <span class="chip ${st[1]}">${esc(st[0])}</span> ${b.language ? `<span class="pill warn">${esc(b.language)}</span>` : ''}<a href="/bookings" class="btn ghost small">Back</a></div>
</header>
<nav class="jobtools" aria-label="Job actions">
  <form method="post" action="/bookings/${b.id}/everyone" onsubmit="return confirm('Email the exam details to the law firm, nurse and client?')"><button class="jtool"${everyone ? '' : ' disabled'}>${ic('mail')}<span>Email everyone</span></button></form>
  ${tool('nurse', b.nurse_id ? 'Change nurse' : 'Assign nurse', 'href="#nurse" data-tab="nurse"')}
  ${b.nurse_id ? tool('mail', 'Message nurse', 'href="#activity" data-msgto="nurse"') : ''}
  ${tool('mail', 'Message law firm', 'href="#activity" data-msgto="firm"')}
  ${tool('file', `Files${docs.length ? ` (${docs.length})` : ''}`, 'href="#files" data-tab="files"')}
  ${tool('invoice', 'Invoice', 'href="#invoice" data-tab="invoice"')}
  ${b.client_phone ? tool('phone', 'Call client', `href="tel:${esc(digits(b.client_phone))}"`) : ''}
  ${tool('print', 'Print', 'href="#" onclick="window.print();return false"')}
  <span class="jtoolgap"></span>
  ${b.cancelled
    ? `<form method="post" action="/bookings/${b.id}/restore"><button class="jtool">${ic('restore')}<span>Restore job</span></button></form>
  <form method="post" action="/bookings/${b.id}/delete" onsubmit="return confirm('Delete this job forever?\\n\\n${esc(String(b.client_name || '').replace(/['\\\\]/g, '’'))}, ${esc(prettyDate(b.dme_date))}\\n\\nIts files, notes, messages and invoice are deleted too. This cannot be undone.')"><button class="jtool danger">${ic('trash')}<span>Delete forever</span></button></form>`
    : `<form method="post" action="/bookings/${b.id}/cancel" onsubmit="return confirm('Cancel this job?\\n\\n${esc(String(b.client_name || '').replace(/['\\\\]/g, '’'))}, ${esc(prettyDate(b.dme_date))}\\n\\nIt stays on record, crossed out, and can be restored. No emails or texts are sent.')"><button class="jtool danger">${ic('cancel')}<span>Cancel job</span></button></form>`}
</nav>
<div class="jobgrid">
<section class="jobmain">
  <div class="jtabs" role="tablist">
    <a role="tab" href="#details" data-tab="details">${ic('details')} Exam details</a>
    <a role="tab" href="#nurse" data-tab="nurse">${ic('nurse')} Nurse${nurse ? `: ${esc(firstName(nurse.name))}` : ' <span class="dotbad"></span>'}</a>
    <a role="tab" href="#files" data-tab="files">${ic('file')} Files <span class="count">${docs.length}</span></a>
    <a role="tab" href="#invoice" data-tab="invoice">${ic('invoice')} Invoicing <span class="chip ${invState[1]}">${invState[0]}</span></a>
  </div>

  <div class="jpanel" data-panel="details">
    <form method="post" action="/bookings/${b.id}">${bookingForm(b, { docs, firmLogin })}<div class="jsave"><button class="btn">Save changes</button></div></form>
  </div>

  <div class="jpanel" data-panel="nurse">
    ${assigned}
    ${nurse ? '' : `<div id="askbox" data-src="/bookings/${b.id}/ask"><section class="askbox"><h3>Ask nurses first</h3><p class="muted">Finding the closest nurses who are free…</p></section></div>
    <h3 class="orassign">Or assign a nurse yourself</h3>`}
    ${nurse ? '<details class="changenurse"><summary class="btn ghost small">Change nurse</summary>' : ''}
    <p class="muted small">${esc(b.state)} nurses in dispatch order: anyone owed appointments this month first, then your <a href="/nurses/order?state=${esc(b.state)}">${esc(b.state)} priority list</a>. Nurses away that day are at the bottom.</p>
    ${list ? `<input type="search" class="candsearch" placeholder="Search these nurses by name, city, phone or email…" aria-label="Search nurses"><div class="cands">${list}</div>` : `<p class="muted">No active nurses in ${esc(b.state)} yet. <a href="/nurses/new">Add one</a>.</p>`}
    ${nurse ? '</details>' : ''}
    <script>(function(){var box=document.getElementById('askbox');if(box){fetch(box.getAttribute('data-src')).then(function(r){return r.text();}).then(function(h){box.innerHTML=h;}).catch(function(){box.innerHTML='<p class="muted">Could not load the list. Refresh the page to try again.</p>';});
  box.addEventListener('click',function(e){var t=e.target.closest('[data-pick]');if(!t)return;var n=Number(t.getAttribute('data-pick')),c=0;[].forEach.call(box.querySelectorAll('.askrow input[type=checkbox]'),function(x){if(x.disabled)return;x.checked=n>0&&c<n&&x.getAttribute('data-ok')==='1';if(x.checked)c++;});});}})();</script>
    <script>(function(){var q=document.querySelector('.candsearch');if(!q)return;
  q.addEventListener('input',function(){var v=q.value.trim().toLowerCase();var more=document.querySelector('.cands details.more');if(v&&more)more.open=true;
    [].forEach.call(document.querySelectorAll('.cands .cand'),function(c){c.style.display=!v||c.dataset.s.indexOf(v)>=0?'':'none';});});})();</script>
  </div>

  <div class="jpanel" data-panel="files">
    <div class="jfilehead"><p>Demand ${docPill(b.demand_status)} &nbsp; Response ${docPill(b.response_status)}</p>${docs.length ? `<a class="btn small" href="/bookings/${b.id}/files.zip">⬇ Download all (${docs.length})</a>` : ''}</div>
    ${gallery ? `<div class="jgallery">${gallery}</div>` : ''}
    ${docs.length ? `<div class="sheetscroll"><table class="sheet jfiles"><thead><tr><th>Type</th><th>File</th><th>Size</th><th>Added</th><th></th></tr></thead><tbody>${fileRows}</tbody></table></div>` : '<p class="muted">No files yet.</p>'}
    <label class="jdrop" data-url="/bookings/${b.id}/docs"><input type="file" multiple hidden>
      <strong>Drop files here</strong><span>or anywhere on this page, or click to choose. They upload right away.</span>
      <span class="jdropstat" aria-live="polite"></span></label>
    ${trashHtml}
    <p class="muted small">Letters, the nurse's summary, exam audio, photos, anything. Up to 150 MB per file. The type is picked from the file name; change it in the list if needed.</p>
  </div>

  <div class="jpanel" data-panel="invoice">
    <form method="post" action="/bookings/${b.id}/billing" class="invform">
      <div class="invtop">
        <label>Bill to<textarea name="billing_address" rows="3" placeholder="${esc(b.law_firm || 'Law firm')}&#10;Street&#10;City, State ZIP">${esc(b.billing_address || '')}</textarea></label>
        <label>Work completed<textarea name="work_completed" rows="3" placeholder="Summary of the service for the invoice">${esc(b.work_completed || `Certified nurse observer attended the defense medical exam of ${b.client_name} on ${prettyDate(b.dme_date)}${b.doctor ? ` with ${b.doctor}` : ''}.`)}</textarea></label>
        <div class="invmeta">
          <label>Invoice #<input name="invoice_number" value="${esc(showInv(b))}" placeholder="${b.id}"></label>
          <label class="check"><input type="checkbox" name="invoice_approved" value="1"${b.invoice_approved ? ' checked' : ''}> Invoice approved</label>
          <div class="muted small">${b.invoice_sent_at ? `Emailed ${esc(prettyStamp(b.invoice_sent_at))}` : 'Not emailed yet'}${b.paid_at ? ` · Paid ${esc(prettyStamp(b.paid_at))}` : ''}</div>
        </div>
      </div>
      <table class="invitems"><thead><tr><th style="width:110px">Code</th><th>Service / item</th><th style="width:80px">Qty</th><th style="width:120px">Price</th><th style="width:120px" class="num">Total</th><th style="width:30px"></th></tr></thead>
      <tbody>${lineItems.map(itemRow).join('')}</tbody></table>
      <div class="invfoot"><button type="button" class="linkbtn addline">+ Add line</button><div class="invtotal">Total <strong data-total>${$(totalNow)}</strong></div></div>
      <div class="invbtns">
        <button class="btn ghost">Save</button>
        <button class="btn" name="produce" value="1">Produce invoice</button>
      </div>
    </form>
    <div class="invact">
      <form method="post" action="/bookings/${b.id}/invoice-email" onsubmit="return confirm('Email this invoice to ${esc(b.requested_email || 'the law firm')}?')"><button class="btn ghost small"${b.requested_email ? '' : ' disabled'}>✉ Email invoice to firm</button></form>
      <form method="post" action="/bookings/${b.id}/paid"><button class="btn ghost small">${b.paid_at ? 'Mark not paid' : '✓ Mark paid'}</button></form>
      ${XERO_ON && !['PAID', 'VOIDED', 'DELETED'].includes(b.xero_status) ? `<form method="post" action="/xero/send/${b.id}"><input type="hidden" name="back" value="job"><button class="btn ghost small xerobtn">${b.xero_invoice_id ? '↻ Update in Xero' : 'Send to Xero'}</button></form>` : ''}
      ${b.xero_invoice_id ? `<span class="chip ${b.xero_status === 'PAID' ? 'ok' : 'info'}">In Xero: ${esc(xeroWord(b.xero_status))}</span>` : ''}${b.xero_error ? `<span class="chip bad" title="${esc(b.xero_error)}">Xero: ${esc(b.xero_error.length > 60 ? b.xero_error.slice(0, 60) + '…' : b.xero_error)}</span>` : ''}
      <a class="btn ghost small" href="/invoices">All invoices</a>
    </div>
  </div>
</section>

<aside class="jobside">
  <section class="card activity" id="activity"><h2>Job Notes <span class="count">${feed.length}</span></h2>
    <form method="post" action="/bookings/${b.id}/activity" class="actform">
      <textarea name="body" rows="2" maxlength="4000" required placeholder="Type a job note…"></textarea>
      <div class="actrow"><select name="to" aria-label="Who sees this note"><option value="team">Team note (office only)</option>${b.nurse_id ? `<option value="nurse">Message to ${esc(firstName(nurse && nurse.name) || 'nurse')} (nurse app + email alert)</option>` : ''}<option value="firm">Message to the law firm (their account + email alert)</option></select><button class="btn small">Add</button></div>
    </form>
    <div class="feed">${feedHtml || '<p class="muted small">Everything that happens on this job shows here: nurse assigned, changes, notes, emails, texts and files.</p>'}</div>
  </section>
</aside>
</div>
<div class="jobbottom">${needsCard(b, nurse, docs, [])}</div>
</div>
<script>(function(){
  document.addEventListener('click',function(e){var a=e.target.closest('[data-msgto]');if(!a)return;var f=document.querySelector('.actform');if(!f)return;f.querySelector('select[name=to]').value=a.getAttribute('data-msgto');var ta=f.querySelector('textarea');ta.placeholder=a.getAttribute('data-msgto')==='firm'?'Type your message to the law firm…':'Type your message to the nurse…';setTimeout(function(){ta.focus();},50);});
  var tabs=document.querySelectorAll('[data-tab]'),panels=document.querySelectorAll('.jpanel');
  var MAP={docs:'files',notes:'details',needs:'details'};
  function show(t){if(!document.querySelector('[data-panel="'+t+'"]'))t='details';
    panels.forEach(function(p){p.hidden=p.dataset.panel!==t;});
    document.querySelectorAll('.jtabs [data-tab]').forEach(function(a){a.classList.toggle('on',a.dataset.tab===t);a.setAttribute('aria-selected',a.dataset.tab===t);});}
  tabs.forEach(function(a){a.addEventListener('click',function(e){e.preventDefault();show(a.dataset.tab);history.replaceState(null,'','#'+a.dataset.tab);if(a.classList.contains('jtool'))document.querySelector('.jtabs').scrollIntoView({block:'nearest'});});});
  var h=location.hash.slice(1);show(MAP[h]||h||'details');
  if(h==='needs'||h==='activity'){var el=document.getElementById(h==='needs'?'needs':'activity');if(el)el.scrollIntoView();}
  // photos open in a viewer
  document.addEventListener('click',function(e){var a=e.target.closest('.jimg,.jimglink');if(!a)return;e.preventDefault();
    var kind=a.dataset.view||'img',tag=kind==='doc'?'iframe':kind==='audio'?'audio':kind==='video'?'video':'img';
    var v=document.createElement('div');v.className='jview jview-'+kind;v.innerHTML='<div class="jviewbar"><span></span><a class="btn small">Download</a><button class="btn ghost small">Close</button></div>';
    var el=document.createElement(tag);if(tag==='audio'||tag==='video'){el.controls=true;el.autoplay=true;}if(tag==='iframe')el.title=a.dataset.name;el.src=a.getAttribute('href');v.appendChild(el);
    v.querySelector('span').textContent=a.dataset.name;v.querySelector('a').href=a.dataset.dl;
    function shut(){v.remove();document.removeEventListener('keydown',key);}function key(ev){if(ev.key==='Escape'){ev.stopPropagation();shut();}}
    v.addEventListener('click',function(ev){if(ev.target===v||ev.target.tagName==='BUTTON')shut();});document.addEventListener('keydown',key,true);document.body.appendChild(v);});
  // drag and drop: files upload on their own
  var dz=document.querySelector('.jdrop');
  if(dz){var stat=dz.querySelector('.jdropstat'),busy=false,depth=0;
    function kindOf(n){n=n.toLowerCase();if(/[.](mp3|m4a|wav|aac|ogg|wma|amr|mp4|mov)$/.test(n))return 'audio';if(n.indexOf('demand')>=0||n.indexOf('notice')>=0)return 'demand';
      if(n.indexOf('response')>=0||n.indexOf('objection')>=0)return 'response';if(n.indexOf('summary')>=0||n.indexOf('report')>=0)return 'summary';return 'other';}
    function send(files){files=[].slice.call(files);if(!files.length||busy)return;busy=true;show('files');var done=0,bad=[];
      (function next(){if(!files.length){if(bad.length){stat.textContent='Could not add: '+bad.join(', ')+'. '+(done?done+' uploaded.':'');stat.className='jdropstat bad';busy=false;if(done)setTimeout(function(){location.hash='files';location.reload();},2500);}
          else{location.hash='files';location.reload();}return;}
        var f=files.shift();stat.className='jdropstat';stat.textContent='Uploading '+f.name+'…';
        var fd=new FormData();fd.append('kind',kindOf(f.name));fd.append('file',f,f.name);
        fetch(dz.dataset.url,{method:'POST',body:fd}).then(function(r){var ok=r.ok&&decodeURIComponent(r.url).indexOf(' uploaded.')>=0;if(ok)done++;else bad.push(f.name);next();}).catch(function(){bad.push(f.name);next();});})();}
    dz.querySelector('input').addEventListener('change',function(){send(this.files);});
    function hasFiles(e){return e.dataTransfer&&[].indexOf.call(e.dataTransfer.types||[],'Files')>=0;}
    window.addEventListener('dragenter',function(e){if(!hasFiles(e))return;depth++;document.body.classList.add('dragging');});
    window.addEventListener('dragleave',function(e){if(!hasFiles(e))return;depth=Math.max(0,depth-1);if(!depth)document.body.classList.remove('dragging');});
    window.addEventListener('dragover',function(e){if(hasFiles(e))e.preventDefault();});
    window.addEventListener('drop',function(e){if(!hasFiles(e))return;e.preventDefault();depth=0;document.body.classList.remove('dragging');send(e.dataTransfer.files);});}
  // invoice lines: add, remove, live totals
  var tb=document.querySelector('.invitems tbody');if(!tb)return;
  function money(n){return '$'+n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});}
  function num(v){return parseFloat(String(v).replace(/[^0-9.-]/g,''))||0;}
  function recalc(){var t=0;tb.querySelectorAll('tr').forEach(function(r,i){r.querySelectorAll('input').forEach(function(inp){inp.name=inp.name.replace(/_[0-9]+$/,'_'+i);});
    var q=num(r.querySelector('[name^=item_qty]').value),p=num(r.querySelector('[name^=item_price]').value);r.querySelector('.lt').textContent=money(q*p);t+=q*p;});
    document.querySelector('[data-total]').textContent=money(t);}
  tb.addEventListener('input',recalc);
  tb.addEventListener('click',function(e){if(e.target.classList.contains('rm')){e.target.closest('tr').remove();recalc();}});
  document.querySelector('.addline').onclick=function(){var r=tb.querySelector('tr');var c=r?r.cloneNode(true):null;if(!c)return;c.querySelectorAll('input').forEach(function(i){i.value=i.name.indexOf('qty')>=0?'1':'';});tb.appendChild(c);recalc();c.querySelector('[name^=item_name]').focus();};
})();</script>`, { active: 'bookings', wide: true });
}

// Printable invoice (print or save as PDF from the browser).
function invoiceDocument(b, items, total, emailOn) {
  const $ = (n) => '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const date = (b.invoice_sent_at || '').slice(0, 10) || today();
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Invoice ${esc(b.invoice_number)} · ${esc(b.client_name)}</title><link rel="stylesheet" href="/style.css?v=${CSS_VERSION}"></head><body class="invdoc">
<div class="invbar noprint"><a class="btn ghost small" href="/bookings/${b.id}#invoice">← Back to job</a><span></span>
<button class="btn small" onclick="window.print()">Print / Save as PDF</button>
<form method="post" action="/bookings/${b.id}/invoice-email" style="display:inline"><button class="btn ghost small"${b.requested_email ? '' : ' disabled'}>✉ Email to ${esc(b.requested_email || 'firm')}</button></form></div>
<main class="invpage">
  <header class="invh"><img src="/logo.png" alt="Nutris" width="190" height="70"><div class="invttl"><h1>INVOICE</h1><dl><dt>Invoice #</dt><dd>${esc(b.invoice_number)}</dd><dt>Date</dt><dd>${esc(prettyDate(date))}</dd><dt>Job</dt><dd>#${b.id}</dd></dl></div></header>
  <section class="invparties">
    <div><h3>From</h3><p><strong>Nutris Legal Nurse Consultants</strong><br>1-833-WE-DO-DME’s (1-833-933-6363)<br>${esc(OFFICE_EMAIL)}</p></div>
    <div><h3>Bill to</h3><p><strong>${esc(b.law_firm || '')}</strong>${b.billing_address ? '<br>' + esc(b.billing_address).replace(/\n/g, '<br>') : ''}${b.requested_by ? `<br>Attn: ${esc(b.requested_by)}` : ''}${b.requested_email ? `<br>${esc(b.requested_email)}` : ''}</p></div>
    <div><h3>Re</h3><p><strong>${esc(b.client_name)}</strong><br>DME ${esc(prettyDate(b.dme_date))}${b.dme_time ? ' at ' + esc(prettyTime(b.dme_time)) : ''}${b.doctor ? `<br>${esc(b.doctor)}` : ''}${b.city ? `<br>${esc([b.city, b.state].filter(Boolean).join(', '))}` : ''}${b.attorney_name ? `<br>Attorney: ${esc(b.attorney_name)}` : ''}</p></div>
  </section>
  ${b.work_completed ? `<p class="invwork">${esc(b.work_completed)}</p>` : ''}
  <table class="invtable"><thead><tr><th>Description</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Amount</th></tr></thead>
  <tbody>${items.map((x) => `<tr><td>${x.code ? `<span class="muted">${esc(x.code)}</span> ` : ''}${esc(x.name)}</td><td class="num">${esc(x.qty)}</td><td class="num">${$(x.price)}</td><td class="num">${$(x.qty * x.price)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">No line items yet.</td></tr>'}</tbody>
  <tfoot><tr><td colspan="3" class="num">Total due</td><td class="num"><strong>${$(total)}</strong></td></tr></tfoot></table>
  <footer class="invfootnote">Thank you for choosing Nutris Legal Nurse Consultants, the Premier DME Authority since 2010. Questions about this invoice? Call 1-833-WE-DO-DME’s or email ${esc(OFFICE_EMAIL)}.</footer>
</main></body></html>`;
}

// Invoices list: every exam's billing in one place.
function invoicesPage(rows, show, month, months, msg) {
  const $ = (n) => '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const t = today();
  const amount = (b) => (b.items_total != null ? b.items_total : fees.parts(b).total);
  const state = (b) => (b.paid_at ? 'paid' : (b.invoice_sent_at || b.invoice_number) ? 'invoiced' : b.dme_date < t ? 'ready' : 'upcoming');
  const counts = { ready: 0, invoiced: 0, paid: 0, upcoming: 0 }; const sums = { ready: 0, invoiced: 0, paid: 0, upcoming: 0 };
  rows.forEach((b) => { const s = state(b); counts[s]++; sums[s] += amount(b); });
  const list = show === 'all' ? rows : rows.filter((b) => state(b) === show);
  const LABEL = { ready: ['Ready to invoice', 'warn'], invoiced: ['Invoiced', 'info'], paid: ['Paid', 'ok'], upcoming: ['Upcoming', 'muted'] };
  const tab = (k, l) => `<a class="itab${show === k ? ' on' : ''}" href="?show=${k}${month ? `&m=${month}` : ''}"><span>${l}</span><b>${k === 'all' ? rows.length : counts[k]}</b>${k !== 'all' ? `<em>${$(sums[k])}</em>` : ''}</a>`;
  return layout('Invoices', `
${flash(msg)}
<div class="head"><h1>Invoices</h1>
<a class="btn ghost small xerolink" href="/xero">Xero${XERO_ON ? ' · connected' : ''}</a>
<form method="get" class="imonth"><input type="hidden" name="show" value="${esc(show)}"><select name="m" onchange="this.form.submit()"><option value="">All months</option>${months.map((m) => `<option value="${m}"${m === month ? ' selected' : ''}>${new Date(m + '-01T00:00:00Z').toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</option>`).join('')}</select></form></div>
<div class="itabs">${tab('ready', 'Ready to invoice')}${tab('invoiced', 'Invoiced, unpaid')}${tab('paid', 'Paid')}${tab('upcoming', 'Upcoming')}${tab('all', 'All')}</div>
<section class="card sheetcard"><div class="sheetscroll"><table class="sheet" data-grid><thead><tr><th>Exam date</th><th>Client</th><th>Law firm</th><th>Nurse</th><th class="num">Amount</th><th>Invoice #</th><th>Status</th><th></th></tr></thead><tbody>
${list.map((b) => { const s = LABEL[state(b)]; return `<tr><td class="nowrap" data-v="${esc(b.dme_date)}">${esc(shortDate(b.dme_date))}</td><td class="strong">${esc(b.client_name)}</td><td>${esc(b.law_firm || '')}</td><td>${esc(b.nurse_name || '—')}</td>
<td class="num" data-v="${amount(b)}">${amount(b) ? $(amount(b)) : '<span class="muted">—</span>'}</td><td>${esc(showInv(b))}</td><td><span class="chip ${s[1]}">${s[0]}</span></td>
<td class="nowrap"><a class="btn ghost small" href="/bookings/${b.id}#invoice">Open</a></td></tr>`; }).join('') || '<tr><td colspan="8" class="muted">Nothing here.</td></tr>'}
</tbody><tfoot><tr><td colspan="4" class="num"><strong>${list.length} exam${list.length === 1 ? '' : 's'}</strong></td><td class="num"><strong>${$(list.reduce((n, b) => n + amount(b), 0))}</strong></td><td colspan="3"></td></tr></tfoot></table></div></section>`, { active: 'invoices' });
}

// Turns a pasted video link into something that can play on the page. Only well-known players are embedded.
function videoEmbed(url) {
  const u = String(url || '');
  let m;
  if ((m = u.match(/^https:\/\/(?:www\.|m\.)?youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)([A-Za-z0-9_-]{6,20})/)) || (m = u.match(/^https:\/\/youtu\.be\/([A-Za-z0-9_-]{6,20})/))) return `https://www.youtube-nocookie.com/embed/${m[1]}`;
  if ((m = u.match(/^https:\/\/(?:www\.)?vimeo\.com\/(?:video\/)?(\d{5,12})/))) return `https://player.vimeo.com/video/${m[1]}`;
  if ((m = u.match(/^https:\/\/(?:www\.)?loom\.com\/(?:share|embed)\/([a-f0-9]{16,40})/))) return `https://www.loom.com/embed/${m[1]}`;
  return '';
}
const VIDEO_AUDIENCE = { both: 'Nurses and law firms', nurse: 'Nurses only', firm: 'Law firms only', office: 'Office only' };
// One video card. base = where the uploaded files are served for this viewer; manage = office (shows who can watch and Remove).
function videoCard(x, base, manage) {
  {
    const emb = x.url ? videoEmbed(x.url) : '';
    const player = x.stored ? `<video controls preload="metadata" src="${base}${x.id}"></video>`
      : emb ? `<iframe src="${esc(emb)}" title="${esc(x.title)}" loading="lazy" allow="accelerometer; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`
      : `<a class="vlink" href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">Open video in a new tab ↗</a>`;
    return `<article class="vcard" data-s="${esc(`${x.title} ${x.note || ''}`.toLowerCase())}"><div class="vplayer">${player}</div>
  <div class="vmeta"><h3>${esc(x.title)}</h3>${x.note ? `<p>${esc(x.note).replace(/\n/g, '<br>')}</p>` : ''}
  ${manage ? `<div class="vfoot"><span class="muted small"><span class="chip ${x.audience === 'office' ? 'muted' : 'info'}">${esc(VIDEO_AUDIENCE[x.audience] || VIDEO_AUDIENCE.both)}</span> Added ${esc(prettyStamp(x.created_at))}${x.stored ? ` · ${(x.size / 1048576).toFixed(1)} MB` : ''}</span>
  <form method="post" action="/videos/${x.id}/delete" onsubmit="return confirm('Remove this video from the library?')"><button class="linkbtn">Remove</button></form></div>` : ''}</div></article>`;
  }
}
// The library as nurses and law firms see it: watch only.
function videoGrid(videos, base) {
  return videos.length ? `<div class="vgrid">${videos.map((x) => videoCard(x, base, false)).join('')}</div>` : '<section class="card"><p class="muted">No videos here yet. Nutris will add them soon.</p></section>';
}
function videosPage(videos, msg, v = {}) {
  const card = (x) => videoCard(x, '/videos/file/', true);
  return layout('Video library', `
${flash(msg)}${v.error ? `<div class="flash bad">${esc(v.error)}</div>` : ''}
<div class="head"><h1>Video library <span class="muted">${videos.length} video${videos.length === 1 ? '' : 's'}</span></h1>${videos.length > 3 ? '<input type="search" class="vsearch" placeholder="Search videos…" aria-label="Search videos">' : ''}</div>
<p class="muted">Videos for nurses and law firms. They watch them from the Videos tab in their own Nutris login; the office always sees everything.</p>
<section class="card"><details class="vadd"${videos.length ? '' : ' open'}><summary class="btn small">+ Add a video</summary>
<form method="post" action="/videos" enctype="multipart/form-data" class="vform">
  <label>Title *<input name="title" value="${esc(v.title || '')}" required maxlength="140" placeholder="How to assign a nurse"></label>
  <label>Link (YouTube, Vimeo or Loom)<input type="url" name="url" value="${esc(v.url || '')}" placeholder="https://…"></label>
  <label>Who can watch<select name="audience">${Object.entries(VIDEO_AUDIENCE).map(([k, l]) => `<option value="${k}"${(v.audience || 'both') === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
  <label class="wide">Short description<input name="note" value="${esc(v.note || '')}" maxlength="400"></label>
  <label class="vdrop wide"><input type="file" name="file" hidden accept=".mp4,.mov,.m4v,.webm,video/*"><strong>Or drop a video file here</strong><span>MP4 or MOV, up to 150 MB</span><span class="vdstat" aria-live="polite"></span></label>
  <button class="btn">Add video</button>
</form></details></section>
${videos.length ? `<div class="vgrid">${videos.map(card).join('')}</div>` : '<section class="card"><p class="muted">No videos yet. Add the first one above: paste a link or drop in a file.</p></section>'}
<script>(function(){var z=document.querySelector('.vdrop');if(!z)return;var inp=z.querySelector('input[type=file]'),st=z.querySelector('.vdstat');
  function show(f){st.textContent='✓ '+f.name+' ('+(f.size/1048576).toFixed(1)+' MB) will upload when you press Add video';z.classList.add('has');}
  inp.addEventListener('change',function(){if(this.files.length)show(this.files[0]);});
  z.addEventListener('dragover',function(e){e.preventDefault();z.classList.add('over');});z.addEventListener('dragleave',function(){z.classList.remove('over');});
  z.addEventListener('drop',function(e){e.preventDefault();z.classList.remove('over');var f=e.dataTransfer.files;if(!f||!f.length)return;try{var dt=new DataTransfer();dt.items.add(f[0]);inp.files=dt.files;show(f[0]);}catch(err){st.textContent='Click here to choose the file instead.';}});
  var form=z.closest('form');form.addEventListener('submit',function(){var b=form.querySelector('button.btn');if(inp.files.length){b.disabled=true;b.textContent='Uploading… keep this page open';}});
  var q=document.querySelector('.vsearch');if(q)q.addEventListener('input',function(){var v=q.value.trim().toLowerCase();[].forEach.call(document.querySelectorAll('.vcard'),function(c){c.style.display=!v||c.dataset.s.indexOf(v)>=0?'':'none';});});
})();</script>`, { active: 'videos', wide: true });
}

// Test copy only: generate made-up data, run the rehearsal, read the results.
function testPage(c, password, msg, result = null) {
  const failed = result ? result.steps.filter((x) => !x.ok) : [];
  return layout('Test tools', `
${flash(msg)}
<div class="head"><h1>Test tools <span class="muted">this copy holds made-up data only</span></h1></div>
<section class="card"><h2>What is in the test copy now</h2>
<p class="tcounts"><strong>${c.bookings}</strong> jobs · <strong>${c.nurses}</strong> nurses · <strong>${c.firms}</strong> law firms (${c.firmUsers} with a login) · <strong>${c.documents}</strong> documents · <strong>${c.messages}</strong> emails and texts written</p>
<p class="muted small">Every made-up nurse and law firm can sign in with the same test password: <code class="temppw">${esc(password)}</code>. Their emails are on the Nurses and Law firms pages. No real email or text can leave this copy.</p></section>
<section class="card"><h2>1. Fill it with made-up data</h2>
<form method="post" action="/test/generate" class="tgen" onsubmit="this.querySelector('button').disabled=true;this.querySelector('button').textContent='Working… this can take a minute'">
  <label>Law firms<input name="firms" type="number" value="20" min="0" max="200"></label>
  <label>Nurses to add<input name="nurses" type="number" value="60" min="0" max="1000"></label>
  <label>Jobs to add<input name="bookings" type="number" value="300" min="0" max="5000"></label>
  <button class="btn">Generate</button>
</form>
<p class="muted small">Jobs are spread from 30 days back to 60 days ahead, with fake demand and response letters (real PDFs you can open), nurse summaries, audio files, invoices, cancellations, missing details and foreign-language clients mixed in. Run it again to add more.</p></section>
<section class="card"><h2>2. Run the rehearsal</h2>
<p>Plays a law firm, the office and a nurse through one full exam on the real pages: request with a demand letter, assigning, reminders, the add-documents link, the nurse's prep call and uploads, invoice, payment, cancel and restore. It also tries to break the privacy rules and times the busiest pages.</p>
<form method="post" action="/test/rehearse" onsubmit="this.querySelector('button').disabled=true;this.querySelector('button').textContent='Running… about 20 seconds'"><button class="btn">Run the rehearsal</button></form>
${result ? `<div class="tresult ${failed.length ? 'bad' : 'ok'}"><strong>${failed.length ? `${failed.length} of ${result.steps.length} checks failed` : `All ${result.steps.length} checks passed`}</strong> in ${(result.took / 1000).toFixed(1)} seconds.</div>
<table class="sheet ttable"><thead><tr><th></th><th>Who</th><th>Step</th><th>Time</th><th>Detail</th></tr></thead><tbody>
${result.steps.map((x) => `<tr class="${x.ok ? '' : 'tfail'}"><td>${x.ok ? '✅' : '❌'}</td><td>${esc(x.who)}</td><td>${esc(x.label)}</td><td class="r">${x.ms ? x.ms + ' ms' : ''}</td><td>${esc([x.status && !x.ok ? `page answered ${x.status}` : '', x.note].filter(Boolean).join(' · '))}</td></tr>`).join('')}
</tbody></table>` : ''}</section>
<section class="card"><h2>3. Start over</h2>
<form method="post" action="/test/wipe" onsubmit="return confirm('Erase every job, nurse, law firm, document and message in this TEST copy?')"><button class="btn ghost">Erase everything in the test copy</button></form></section>`, { active: 'test' });
}

function backupPage(backups, msg, { docCount = 0, docBytes = 0 } = {}) {
  const mb = (n) => (n / 1048576).toFixed(n > 10485760 ? 0 : 1) + ' MB';
  return layout('Backups', `
${flash(msg)}
<div class="head"><h1>Backups</h1></div>
<section class="card"><h2>How Nutris data is protected</h2>
<ul class="bklist">
  <li><strong>Every night</strong> the app saves a complete copy of the database (jobs, nurses, law firms, notes, invoices) and keeps the last 14 nights.</li>
  <li><strong>Every day</strong> Render, the hosting company, takes a snapshot of the whole disk, including uploaded files and these nightly copies, and keeps each for at least 7 days.</li>
  <li><strong>Your own copy:</strong> download one below and keep it somewhere outside the app, such as the office's secure drive. Once a week is a sensible habit.</li>
</ul>
<div class="actions"><a class="btn" href="/backup/db">Download database copy</a> <a class="btn ghost" href="/backup/all.zip">Download everything (database + ${docCount} files, about ${mb(docBytes)})</a>
<form method="post" action="/backup/now" class="inline"><button class="btn ghost">Save a copy now</button></form></div>
<p class="muted small">These downloads contain client and exam information. Store them as carefully as the app itself, and never email them.</p></section>
<section class="card"><h2>Nightly copies kept on the server <span class="count">${backups.length}</span></h2>
${backups.length ? `<table class="sheet"><thead><tr><th>Night of</th><th>Saved</th><th>Size</th><th></th></tr></thead><tbody>${backups.map((x) => `<tr><td>${esc(prettyDate(x.day))}</td><td>${esc(prettyStamp(x.at))}</td><td>${mb(x.size)}</td><td><a href="/backup/file/${esc(x.name)}">Download</a></td></tr>`).join('')}</tbody></table>` : '<p class="muted">The first copy is made within a minute of the app starting.</p>'}
</section>`, { active: '' });
}

function nursesPage(nurses, msg) {
  const byState = {};
  nurses.forEach((n) => (byState[n.state] = byState[n.state] || []).push(n));
  const blocks = Object.keys(byState).sort().map((st) => `
<section class="card" data-nst="${esc(st)}"><h2>${esc(STATE_NAMES[st] || st)} <span class="count">${byState[st].length}</span></h2>
${byState[st].map((n) => `<a class="row" href="/nurses/${n.id}" data-s="${esc([n.name, n.city, n.state, STATE_NAMES[n.state], n.phone, String(n.phone || '').replace(/\D/g, ''), n.email].filter(Boolean).join(' ').toLowerCase())}">
  <div class="when"><strong>${n.priority >= 99 ? '—' : '#' + esc(n.priority)}</strong><span>priority</span></div>
  <div class="what"><strong>${esc(n.name)}</strong><span>${esc([n.city, n.phone, n.email].filter(Boolean).join(' · '))}${n.email ? '' : `${n.city || n.phone ? ' · ' : ''}<em class="noemail">no email on file</em>`}</span></div>
  <div class="who">${n.away_until ? `<span class="pill muted">Away until ${esc(shortDate(n.away_until))}</span> ` : ''}${n.exam_count ? `<span class="pill">${n.exam_count} exams</span> ` : ''}${n.priority >= 99 ? '<span class="pill warn">No priority</span> ' : ''}${n.password_hash ? '<span class="pill ok">App login</span> ' : ''}${n.weekly_promise ? `<span class="pill">${n.weekly_promise}/month promised</span>` : ''}${n.active ? '' : ' <span class="pill muted">Inactive</span>'}</div>
</a>`).join('')}</section>`).join('');
  return layout('Nurses', `
${flash(msg)}
<div class="head"><h1>Nurses</h1><div><a class="btn ghost small" href="/nurses/contacts">ZIPs and emails</a> <a class="btn ghost small" href="/nurses/order">Set priority order</a> <a class="btn ghost small" href="/import/nurses">Paste a list</a> <a class="btn small" href="/nurses/new">+ Add nurse</a></div></div>
<div class="nsearchbar"><input type="search" class="nsearch" placeholder="Search nurses by name, city, state, phone or email…" aria-label="Search nurses" autofocus><span class="muted small nsearchn"></span></div>
${blocks || '<section class="card"><p class="muted">No nurses yet. Add your first one.</p></section>'}
<script>(function(){var q=document.querySelector('.nsearch');if(!q)return;var out=document.querySelector('.nsearchn');
  function run(){var v=q.value.trim().toLowerCase(),n=0;
    [].forEach.call(document.querySelectorAll('section[data-nst]'),function(sec){var any=false;
      [].forEach.call(sec.querySelectorAll('a.row'),function(r){var ok=!v||r.dataset.s.indexOf(v)>=0;r.style.display=ok?'':'none';if(ok){any=true;n++;}});
      sec.style.display=any?'':'none';});
    out.textContent=v?(n+' found'):'';}
  q.addEventListener('input',run);if(q.value)run();})();</script>`, { active: 'nurses' });
}

function nurseForm(n = {}) {
  return `<div class="form"><fieldset>
  ${nameBoxes('name', '', n, { required: true, firstAttrs: 'autocomplete="off"', lastAttrs: 'autocomplete="off"' })}
  <label>Phone<input type="tel" name="phone" value="${esc(n.phone)}"></label>
  <label>Email (also their app login)<input type="email" name="email" value="${esc(n.email)}"></label>
  <label>State *<select name="state" required>${opt('', n.state, 'Choose')}${STATES.map((s) => opt(s, n.state, STATE_NAMES[s])).join('')}</select></label>
  <label>Home city<input name="city" value="${esc(n.city)}"></label>
  <label>Home ZIP code<input name="zip" value="${esc(n.zip || '')}" inputmode="numeric" maxlength="5" placeholder="Used to find the closest nurse"></label>
  <label>Priority (1 = asked first)<input type="number" min="1" name="priority" value="${esc(n.priority ?? '')}"></label>
  <label>Promised appointments / month<input type="number" min="0" name="weekly_promise" value="${esc(n.weekly_promise ?? 0)}"></label>
  <label>Max travel (miles)<input type="number" min="0" name="radius_miles" value="${esc(n.radius_miles ?? '')}"></label>
  <label class="check"><input type="checkbox" name="active" value="1"${n.active === 0 ? '' : ' checked'}> Active</label>
  <label class="wide">Notes<textarea name="notes" rows="3">${esc(n.notes)}</textarea></label>
</fieldset></div>`;
}

function accountCard(n, temp) {
  if (!n.id) return '';
  const active = !!n.password_hash;
  const waiting = active && n.must_change;
  const expired = waiting && n.temp_expires && n.temp_expires < new Date().toISOString();
  const pw = temp && temp.password;
  const smsText = pw ? `Hi ${n.name.split(' ')[0]}, your Nutris nurse app login: sign in at ${temp.url}/nurse/login with ${n.email} and temporary password ${pw}. You'll choose your own password right after.` : '';
  return `<section class="card" id="login"><h2>App login</h2>
${!n.email ? '<p class="muted">Add her email above and save, then you can create her login.</p>' : `
<p>${!active ? '<span class="chip muted">No login yet</span>'
    : expired ? '<span class="chip bad">Temporary password expired</span> Make a new one below.'
      : waiting ? `<span class="chip warn">Temporary password given</span> She hasn't signed in and chosen her own yet. Works until ${esc(prettyDate(n.temp_expires.slice(0, 10)))}.`
        : `<span class="chip ok">Active</span> Signs in as ${esc(n.email)}${n.last_login ? ` · last sign-in ${esc(prettyDate(n.last_login.slice(0, 10)))}` : ''}`}</p>
${pw ? `<div class="tempbox">
  <p><strong>Temporary password for ${esc(n.name.split(' ')[0])}</strong> (shown only now)</p>
  <div class="linkbox"><input readonly value="${esc(pw)}" onclick="this.select()" class="temppw">
  <button type="button" class="btn ghost small" onclick="navigator.clipboard.writeText('${esc(pw)}');this.textContent='Copied'">Copy</button>
  ${n.phone ? `<a class="btn small" href="${esc(`sms:${digits(n.phone)}?&body=${encodeURIComponent(smsText)}`)}">Text it to her</a>` : ''}</div>
  <p class="muted small">She signs in at <strong>${esc(temp.url)}/nurse/login</strong> with <strong>${esc(n.email)}</strong> and this password, then chooses her own. It works once and expires in 7 days.${temp.emailed ? ' We also emailed it to her.' : ''}</p>
</div>` : ''}
<form method="post" action="/nurses/${n.id}/temp" class="acct tempform">
  <button class="btn small">${!active ? 'Create login' : 'Reset password'}</button>
  <label class="check small"><input type="checkbox" name="email_it" value="1"> Also email it to ${esc(n.email)}</label>
</form>
${active ? `<form method="post" action="/nurses/${n.id}/revoke" onsubmit="return confirm('Turn off her app login? She will be signed out.')"><button class="btn ghost small">Turn off login</button></form>` : ''}`}
</section>`;
}

function timeOffCard(n, timeOff) {
  const t = today();
  return `<section class="card"><h2>Time off</h2>
${timeOff.length ? timeOff.map((o) => `<div class="doc ${o.end_date < t ? 'pastoff' : ''}"><span class="pill ${o.start_date <= t && o.end_date >= t ? 'warn' : o.end_date < t ? 'muted' : 'info'}">${o.start_date <= t && o.end_date >= t ? 'Away now' : o.end_date < t ? 'Past' : 'Upcoming'}</span>
 ${esc(prettyDate(o.start_date))} to ${esc(prettyDate(o.end_date))}${o.note ? ' · ' + esc(o.note) : ''} <span class="muted small">${o.added_by === 'nurse' ? 'added by her' : o.added_by === 'import' ? 'from the sheet' : ''}</span>
 <form method="post" action="/nurses/${n.id}/timeoff-delete" style="display:inline"><input type="hidden" name="time_off_id" value="${o.id}"><button class="linkbtn">Remove</button></form></div>`).join('') : '<p class="muted">No time off on record.</p>'}
<form method="post" action="/nurses/${n.id}/timeoff" class="upload">
  <label>From<input type="date" name="start_date" required></label><label>To<input type="date" name="end_date" required></label>
  <label style="flex:1 1 200px">Note<input name="note" placeholder="Vacation, jury duty"></label><button class="btn ghost small">Add time off</button>
</form></section>`;
}

function mergeCard(n, others) {
  return `<details class="card mergecard"><summary><strong>Merge with another nurse</strong> <span class="muted small">for duplicates like "Jen" and "Jennifer"</span></summary>
<form method="post" action="/nurses/${n.id}/merge" class="upload" onsubmit="return confirm('Move all of ${esc(n.name).replace(/'/g, '')}\'s exams and time off to the nurse you picked, then delete ${esc(n.name).replace(/'/g, '')}? This cannot be undone.')">
  <label style="flex:1 1 260px">Merge ${esc(n.name)} into<select name="into" required><option value="">Choose the nurse to keep</option>${others.map((o) => `<option value="${o.id}">${esc(o.name)} (${esc(o.state)})</option>`).join('')}</select></label>
  <button class="btn ghost small">Merge</button>
</form><p class="muted small">All of ${esc(n.name)}'s exams and time off move to the nurse you keep, then ${esc(n.name)} is removed. The kept nurse's details stay; blanks are filled from ${esc(n.name)}.</p></details>`;
}

function nurseEditPage(n, msg, history = [], temp = null, extra = {}) {
  const isNew = !n.id;
  return layout(isNew ? 'Add nurse' : n.name, `
${flash(msg)}
<div class="head"><h1>${isNew ? 'Add nurse' : esc(n.name)}</h1><a href="/nurses" class="btn ghost small">Back</a></div>
<form method="post" action="${isNew ? '/nurses' : '/nurses/' + n.id}" class="card">${nurseForm(n)}<button class="btn">${isNew ? 'Add nurse' : 'Save changes'}</button></form>
${accountCard(n, temp)}
${!isNew && extra.timeOff ? timeOffCard(n, extra.timeOff) : ''}
${isNew ? '' : historyCard('Exams', history)}
${!isNew && extra.others ? mergeCard(n, extra.others) : ''}
${isNew ? '' : removeNurseCard(n, history.length)}`, { active: 'nurses' });
}

// Bottom of a nurse's page: take her out of the lists, or delete her for good when there is no history to lose.
function removeNurseCard(n, jobs) {
  const safe = String(n.name || '').replace(/['\\]/g, '');
  return `<section class="card removecard"><h2>Remove this nurse</h2>
${jobs ? `<p><strong>${esc(n.name)}</strong> has <strong>${jobs}</strong> job${jobs === 1 ? '' : 's'} on record. Deleting her would erase who covered those exams, so she cannot be deleted. ${n.active === 0 ? 'She is already inactive: she is hidden from every list and cannot sign in.' : 'Make her inactive instead: she disappears from Ask nurses first, the assign lists and the nurse lists, and she can no longer sign in. Her past jobs stay as they are.'}</p>
${n.active === 0 ? `<form method="post" action="/nurses/${n.id}/remove"><input type="hidden" name="do" value="reactivate"><button class="btn ghost small">Make active again</button></form>` : `<form method="post" action="/nurses/${n.id}/remove" onsubmit="return confirm('Make ${esc(safe)} inactive? She will be hidden from every list and signed out.')"><input type="hidden" name="do" value="deactivate"><button class="btn ghost small danger">Make inactive</button></form>`}
<p class="muted small">If this is a duplicate of another nurse, use “Merge” above to move her jobs across; the duplicate can then be deleted.</p>`
    : `<p><strong>${esc(n.name)}</strong> has no jobs on record, so she can be deleted for good. This also removes her login, time off and any open job offers. It cannot be undone.</p>
<form method="post" action="/nurses/${n.id}/remove" onsubmit="return confirm('Delete ${esc(safe)} forever? This cannot be undone.')"><input type="hidden" name="do" value="delete"><button class="btn ghost small danger">Delete this nurse forever</button></form>`}
</section>`;
}

function notFound() {
  return layout('Not found', '<section class="card"><h1>Not found</h1><p><a href="/">Back to Today</a></p></section>');
}

function historyCard(title, rows) {
  const done = rows.filter((b) => !b.cancelled && b.dme_date < today()).length;
  return `<section class="card"><h2>${title} <span class="count">${rows.length}</span></h2>
<p class="muted">${done} completed · ${rows.length - done} upcoming or cancelled</p>
${rows.length ? rows.map((b) => bookingRow(b, b.cancelled ? ' <span class="pill muted">Cancelled</span>' : '')).join('') : '<p class="muted">Nothing yet.</p>'}</section>`;
}

// ---------- law firms (staff) ----------
function firmsPage(firms, base, msg, accounts = '') {
  const rows = firms.map((f) => {
    const url = `${base}/r/${f.token}`;
    const msgText = `Book a Nutris nurse for your client's DME here: ${url}`;
    return `<div class="firm">
  <div class="what"><strong>${f.is_general ? 'General booking link' : esc(f.name)}</strong>
    <span>${f.is_general ? 'For any firm that is not saved yet. They type their firm name.' : esc([f.contact_name, f.email, f.phone].filter(Boolean).join(' · '))}</span></div>
  <div class="linkbox"><input readonly value="${esc(url)}" onclick="this.select()">
    <button type="button" class="btn ghost small" onclick="navigator.clipboard.writeText('${esc(url)}');this.textContent='Copied'">Copy</button>
    ${f.phone ? `<a class="btn ghost small" href="${esc(`sms:${digits(f.phone)}?&body=${encodeURIComponent(msgText)}`)}">Text it</a>` : ''}
    ${f.email ? `<a class="btn ghost small" href="${esc(gmailCompose(f.email, 'Nutris booking link', msgText))}" target="_blank" rel="noopener">Email it</a>` : ''}
    ${f.is_general ? '' : `<a class="btn ghost small" href="/firms/${f.id}">History &amp; edit</a>`}
  </div></div>`;
  }).join('');
  return layout('Law firms', `
${flash(msg)}
<div class="head"><h1>Law firms</h1><div><a class="btn ghost small" href="/emails">Emails</a> <a class="btn ghost small" href="/import/firms">Paste a list</a> <a class="btn small" href="/firms/new">+ Add firm</a></div></div>
${accounts}
<p class="muted">Each firm gets its own booking link. Send it by text or email. Requests they submit appear on Today as a new request.</p>
<section class="card">${rows}</section>`, { active: 'firms' });
}

function firmEditPage(f = {}, msg, history = []) {
  const isNew = !f.id;
  return layout(isNew ? 'Add firm' : f.name, `
${flash(msg)}
<div class="head"><h1>${isNew ? 'Add law firm' : esc(f.name)}</h1><a href="/firms" class="btn ghost small">Back</a></div>
<form method="post" action="${isNew ? '/firms' : '/firms/' + f.id}" class="card"><div class="form"><fieldset>
  <label>Firm name *<input name="name" value="${esc(f.name)}" required></label>
  ${nameBoxes('contact_name', 'Main contact:', f, { firstAttrs: 'placeholder="Attorney or paralegal"' })}
  <label>Email<input type="email" name="email" value="${esc(f.email)}"></label>
  <label>Phone<input type="tel" name="phone" value="${esc(f.phone)}"></label>
  ${isNew ? '' : `<label class="check"><input type="checkbox" name="active" value="1"${f.active === 0 ? '' : ' checked'}> Booking link is on</label>`}
</fieldset></div><button class="btn">${isNew ? 'Add firm' : 'Save changes'}</button></form>
${isNew ? '' : historyCard('Clients and appointments', history)}`, { active: 'firms' });
}

// ---------- public booking form (law firms, no login) ----------
function requestPage(firm, v = {}, error = '') {
  const docBlock = (key, label) => `<div class="docask"><strong>${label}</strong>
  <input type="file" name="${key}_file" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.heic,.tif,.tiff">
  <label class="check"><input type="radio" name="${key}_status" value="Don't have it yet" checked> No file now, I'll send it later</label>
  <label class="check"><input type="radio" name="${key}_status" value="Won't have it"> There won't be one</label></div>`;
  return layout('Book a nurse', `
<div class="public">
  <div class="pubhead"><img src="/logo.png" alt="Nutris" width="310" height="115">
    <h1>Book a nurse for a DME</h1>
    <p class="muted">${firm.is_general ? 'Takes about a minute.' : `For ${esc(firm.name)}. Takes about a minute.`}</p></div>
  ${error ? `<div class="flash bad">${esc(error)}</div>` : ''}
  <form method="post" enctype="multipart/form-data" class="card"><div class="form">
    <fieldset><legend>Your client</legend>
      <label>Client first name *<input name="client_first" value="${esc(nameParts(v)[0])}" required autocomplete="off"></label>
      <label>Client last name *<input name="client_last" value="${esc(nameParts(v)[1])}" required autocomplete="off"></label>
      <label>Client phone (required later)<input type="tel" name="client_phone" value="${esc(v.client_phone)}" autocomplete="off"></label>
      <label>Client's preferred language<select name="language"><option value="">English</option><option value="Spanish"${v.language === 'Spanish' ? ' selected' : ''}>Spanish</option><option value="American Sign Language"${v.language === 'American Sign Language' ? ' selected' : ''}>American Sign Language</option><option value="Arabic"${v.language === 'Arabic' ? ' selected' : ''}>Arabic</option><option value="Armenian"${v.language === 'Armenian' ? ' selected' : ''}>Armenian</option><option value="Cantonese"${v.language === 'Cantonese' ? ' selected' : ''}>Cantonese</option><option value="Farsi"${v.language === 'Farsi' ? ' selected' : ''}>Farsi</option><option value="Hindi"${v.language === 'Hindi' ? ' selected' : ''}>Hindi</option><option value="Japanese"${v.language === 'Japanese' ? ' selected' : ''}>Japanese</option><option value="Korean"${v.language === 'Korean' ? ' selected' : ''}>Korean</option><option value="Mandarin"${v.language === 'Mandarin' ? ' selected' : ''}>Mandarin</option><option value="Portuguese"${v.language === 'Portuguese' ? ' selected' : ''}>Portuguese</option><option value="Punjabi"${v.language === 'Punjabi' ? ' selected' : ''}>Punjabi</option><option value="Russian"${v.language === 'Russian' ? ' selected' : ''}>Russian</option><option value="Tagalog"${v.language === 'Tagalog' ? ' selected' : ''}>Tagalog</option><option value="Vietnamese"${v.language === 'Vietnamese' ? ' selected' : ''}>Vietnamese</option><option value="Other"${v.language === 'Other' ? ' selected' : ''}>Other (tell us in the notes)</option></select></label>
      <label>Client email<input type="email" name="client_email" value="${esc(v.client_email)}"></label>
    </fieldset>
    <fieldset><legend>The exam</legend>
      <label>Date *<input type="date" name="dme_date" value="${esc(v.dme_date)}" required></label>
      <label>Time *<input type="time" name="dme_time" value="${esc(v.dme_time)}" required></label>
      <label>Doctor<input name="doctor" value="${esc(v.doctor)}"></label>
      <label class="wide">Street address *<input name="address" value="${esc(v.address)}" required></label>
      <label>City *<input name="city" value="${esc(v.city)}" required></label>
      <label>State *<select name="state" required>${opt('', v.state, 'Choose')}${STATES.map((s) => opt(s, v.state, STATE_NAMES[s])).join('')}</select></label>
      <label>ZIP code *<input name="zip" value="${esc(v.zip)}" required inputmode="numeric" maxlength="10" autocomplete="postal-code"></label>
    </fieldset>
    <fieldset><legend>Documents</legend>
      ${docBlock('demand', 'Demand letter or exam notice')}
      ${docBlock('response', 'Response or objection letter')}
    </fieldset>
    <fieldset><legend>You</legend>
      ${firm.is_general ? `<label>Law firm *<input name="law_firm" value="${esc(v.law_firm)}" required></label>` : ''}
      ${nameBoxes('requested_by', 'Your', { ...v, requested_by: v.requested_by ?? firm.contact_name }, { required: true })}
      <label>Your email *<input type="email" name="requested_email" value="${esc(v.requested_email ?? firm.email)}" required></label>
      <label class="wide">Anything we should know<textarea name="notes" rows="3" placeholder="Interpreter, transportation, special instructions">${esc(v.notes)}</textarea></label>
      <label class="hp">Website<input name="website" tabindex="-1" autocomplete="off"></label>
    </fieldset>
  </div><button class="btn big">Send request</button>
  <p class="muted small">Files up to 15 MB each. Need help? Call 1-833-WE-DO-DME’s.</p></form>
</div>`, { nav: false });
}

function requestThanks(firm, b) {
  const q = new URLSearchParams({ email: b.requested_email || '', name: b.requested_by || '', firm_name: b.law_firm || '' });
  return layout('Request received', `
<div class="public"><div class="pubhead"><a href="/"><img src="/logo.png" alt="Nutris" width="310" height="115"></a></div>
<section class="card center"><h1>Request received</h1>
<p>We have your request for <strong>${esc(b.client_name)}</strong>${b.dme_date ? ` on <strong>${esc(prettyDate(b.dme_date))}${b.dme_time ? ' at ' + esc(prettyTime(b.dme_time)) : ''}</strong>` : ''}.</p>
<p class="muted">Nutris will confirm your nurse shortly.${b.requested_email ? ` A confirmation is on its way to <strong>${esc(b.requested_email)}</strong> from ${esc(OFFICE_EMAIL)}.` : ''} Questions? Call 1-833-WE-DO-DME’s.</p>
</section>
<section class="card center acctcta"><h2>Save time next booking</h2>
<p>With a Nutris account you book in seconds, track every exam, see your nurse, and upload letters. The Nutris office sets it up and emails you your login. Just ask: 1-833-WE-DO-DME’s.</p>
<p><a class="btn ghost" href="/firm/login">Sign in</a></p>
<p class="small"><a href="${firm.is_general ? '/' : '/r/' + esc(firm.token)}">Book another exam</a></p></section></div>`, { nav: false });
}

function requestGone() {
  return layout('Link not found', `<div class="public"><section class="card center"><h1>This booking link isn't active</h1><p class="muted">Please call Nutris at 1-833-WE-DO-DME’s.</p></section></div>`, { nav: false });
}

// ---------- paste-in import ----------
const IMPORT = {
  nurses: {
    title: 'Paste a nurse list',
    back: '/nurses',
    help: 'Copy the rows from your spreadsheet, header row included, and paste them here. Columns it understands: Name, Phone, State, City, Priority, Promised appts / month, Max radius (mi), Notes. Only Name and State are required.',
    example: 'Name\tPhone\tState\tCity\tPriority\tPromised appts / month\nJane Smith\t661-555-0100\tCA\tValencia\t1\t3',
    cols: [['name', 'Name'], ['phone', 'Phone'], ['state', 'State'], ['city', 'City'], ['priority', 'Priority'], ['weekly_promise', 'Promised / month'], ['radius_miles', 'Radius']],
  },
  firms: {
    title: 'Paste a law firm list',
    back: '/firms',
    help: 'Copy the rows from your spreadsheet, header row included, and paste them here. Columns it understands: Firm, Contact, Email, Phone. Only the firm name is required. Each firm gets its own booking link.',
    example: 'Firm\tContact\tEmail\tPhone\nSample Law Group\tPat Lee\tpat@example.com\t661-555-0199',
    cols: [['name', 'Firm'], ['contact_name', 'Contact'], ['email', 'Email'], ['phone', 'Phone']],
  },
};

function importPage(kind, text = '', preview = null) {
  const c = IMPORT[kind];
  let table = '';
  if (preview) {
    const good = preview.items.filter((i) => !i.problem || i.warnOnly);
    const dupes = preview.items.filter((i) => i.duplicate).length;
    table = `<section class="card"><h2>Preview <span class="count">${preview.items.length} rows</span></h2>
<p class="muted">${preview.hasHeader ? 'Header row found.' : 'No header row found, so columns were read in the standard order.'}
 ${good.length - dupes} will be added${dupes ? `, ${dupes} already in the app will be skipped` : ''}${preview.items.length - good.length ? `, ${preview.items.length - good.length} have a problem and will be skipped` : ''}.</p>
<div class="tablewrap"><table class="grid-table"><thead><tr><th></th>${c.cols.map(([, l]) => `<th>${l}</th>`).join('')}</tr></thead><tbody>
${preview.items.map((i) => `<tr class="${i.problem && !i.warnOnly ? 'bad' : i.duplicate ? 'skip' : ''}"><td>${i.problem && !i.warnOnly ? `<span class="pill bad">${esc(i.problem)}</span>` : i.duplicate ? '<span class="pill muted">Already added</span>' : i.problem ? `<span class="pill warn">${esc(i.problem)}</span>` : '<span class="pill ok">Add</span>'}</td>
${c.cols.map(([k]) => `<td>${esc(i[k] ?? '')}</td>`).join('')}</tr>`).join('')}
</tbody></table></div>
${good.length - dupes > 0 ? `<form method="post"><input type="hidden" name="step" value="import"><textarea name="data" hidden>${esc(text)}</textarea>
<button class="btn">Add ${good.length - dupes} ${kind === 'nurses' ? 'nurse' : 'firm'}${good.length - dupes === 1 ? '' : 's'}</button></form>` : ''}
</section>`;
  }
  return layout(c.title, `
<div class="head"><h1>${c.title}</h1><a href="${c.back}" class="btn ghost small">Back</a></div>
<form method="post" class="card"><input type="hidden" name="step" value="preview">
<p>${c.help}</p>
<textarea name="data" rows="10" class="paste" placeholder="${esc(c.example)}" required>${esc(text)}</textarea>
<button class="btn">Preview</button></form>
${table}`, { active: kind });
}

function statusLabel(i) {
  return i.availability ? 'Availability note' : i.problem ? i.problem : i.duplicate ? 'Already added' : i.cancelled ? 'Add (cancelled)' : 'Add';
}
function statusClass(i) {
  if (i.availability) return i.awayKnown ? 'info' : 'muted';
  return i.duplicate ? 'muted' : i.problem ? 'bad' : i.cancelled ? 'muted' : 'ok';
}

function bookingImportPage(text = '', year, preview = null) {
  let table = '';
  if (preview) {
    const items = preview.items;
    const add = items.filter((i) => !i.problem && !i.duplicate);
    const av = items.filter((i) => i.availability);
    const bad = items.filter((i) => i.problem && !i.availability);
    const dup = items.filter((i) => i.duplicate);
    table = `<section class="card"><h2>Preview <span class="count">${items.length} rows</span></h2>
<p><strong>${add.length}</strong> jobs will be added${add.filter((i) => i.cancelled).length ? ` (${add.filter((i) => i.cancelled).length} of them cancelled)` : ''},
 with <strong>${preview.newFirms.length}</strong> new law firms and <strong>${preview.newNurses.length}</strong> new nurses.
 ${dup.length ? `${dup.length} already in the app will be skipped. ` : ''}${av.length ? `${av.filter((i) => i.awayKnown).length} "not available" notes will be saved as nurse time off${av.some((i) => !i.awayKnown) ? `; ${av.filter((i) => !i.awayKnown).length} name a nurse who isn't in the app and will be skipped` : ''}. ` : ''}${bad.length ? `${bad.length} rows have a problem and will be skipped.` : ''}</p>
${preview.newNurses.length ? `<p class="muted small">New nurses: ${preview.newNurses.map(esc).join(', ')}. Their state is guessed from their jobs; add phone numbers and priority on the Nurses page.</p>` : ''}
${preview.notFound && preview.notFound.length ? `<p class="flash warnbox">These columns were not found in your header row, so they will be left blank: <strong>${preview.notFound.map(esc).join(', ')}</strong>. Check the spelling in the sheet's first row.</p>` : ''}
<div data-grid class="sheetwrap">
${sheetToolbar([['status', 'Result', uniq(items.map((i) => statusLabel(i)))], ['state', 'State', uniq(items.map((i) => i.state))]], 'Search the pasted rows')}
<div class="sheetscroll tall"><table class="sheet"><thead><tr><th>Result</th><th>Exam date</th><th>Time</th><th>Law firm</th><th>Client</th><th>Where</th><th>Nurse</th><th>Language</th><th data-num>Fee</th></tr></thead><tbody>
${items.map((i) => { const lab = statusLabel(i); return `<tr data-status="${esc(lab)}" data-state="${esc(i.state || '')}" class="${i.availability || i.duplicate ? 'is-cx' : ''}">
<td data-v="${esc(lab)}"><span class="chip ${statusClass(i)}">${esc(lab)}</span></td>
<td data-v="${esc(i.dme_date || '')}" class="nowrap">${esc(shortDate(i.dme_date))}</td>
<td data-v="${esc(i.dme_time || '')}" class="nowrap">${esc(prettyTime(i.dme_time))}</td>
<td>${esc(i.law_firm || '')}</td>
<td class="strong">${esc(i.availability ? i.note : i.client_name || '')}</td>
<td>${esc([i.city, i.state].filter(Boolean).join(', '))}</td>
<td>${esc(i.nurse || '')}</td>
<td>${i.language && !/^english/i.test(i.language) ? `<span class="chip lang">${esc(i.language.length > 18 ? i.language.slice(0, 18) + '…' : i.language)}</span>` : ''}</td>
<td data-v="${esc(feeNumber(i.fee))}" class="nowrap">${esc(money(i.fee))}</td></tr>`; }).join('')}
</tbody></table></div></div>
${add.length ? `<form method="post"><input type="hidden" name="step" value="import"><input type="hidden" name="year" value="${esc(year)}"><textarea name="data" hidden>${esc(text)}</textarea>
<button class="btn">Add ${add.length} jobs</button></form>` : ''}</section>`;
  }
  return layout('Paste jobs', `
<div class="head"><h1>Paste jobs from a spreadsheet</h1><a href="/bookings" class="btn ghost small">Back</a></div>
<form method="post" class="card"><input type="hidden" name="step" value="preview">
<p>Copy the rows from the office booking sheet, header row included, and paste them here. It reads the usual columns: Date of Exam, Date Rec'd, Attorney, Client, Client Phone #, Foreign Language, How much, Nurse Assigned, Contact, Email, Where, What Time, Doctor, Notes, Missing info, Cancelled, Invoice Approved, Report &amp; Audio Received, Invoice. Law firms and nurses that are not in the app yet are added for you.</p>
<label style="max-width:220px">Year of these exams<input type="number" name="year" value="${esc(year)}" min="2015" max="2100"></label>
<textarea name="data" rows="10" class="paste" placeholder="Date of Exam&#9;Date Rec'd&#9;Attorney&#9;Client&#9;..." required>${esc(text)}</textarea>
<button class="btn">Preview</button></form>
${table}`, { active: 'bookings', wide: true });
}

function nurseOrderPage(st, states, list, msg) {
  return layout(`${st} priority`, `
${flash(msg)}
<div class="head"><h1>${esc(st)} priority order</h1><a href="/nurses" class="btn ghost small">Back</a></div>
<div class="tabs">${states.map((x) => `<a href="/nurses/order?state=${esc(x.state)}" class="${x.state === st ? 'on' : ''}">${esc(x.state)} <span class="muted">${x.n}</span></a>`).join('')}</div>
<p class="muted">Drag nurses into the order you offer them work, or use the arrows. Number 1 is asked first. Anyone owed appointments for the month still jumps ahead on a booking.</p>
<form method="post" class="card" id="orderform"><input type="hidden" name="order" id="order">
<ol class="orderlist" id="orderlist">
${list.map((n) => `<li draggable="true" data-id="${n.id}"><span class="grip">⋮⋮</span><span class="num"></span><strong>${esc(n.name)}</strong>
  <span class="muted small">${esc(n.city || '')}${n.weekly_promise ? ` · ${n.weekly_promise}/month promised` : ''}${n.away ? ` · away ${esc(shortDate(n.away.start_date))}–${esc(shortDate(n.away.end_date))}` : ''}</span>
  <span class="arrows"><button type="button" class="linkbtn up" aria-label="Move up">▲</button><button type="button" class="linkbtn down" aria-label="Move down">▼</button></span></li>`).join('')}
</ol>
${list.length ? '<button class="btn">Save order</button>' : '<p class="muted">No active nurses in this state.</p>'}
</form>
<script>
(function(){
  var ol=document.getElementById('orderlist'); if(!ol) return; var drag=null;
  function renum(){ Array.prototype.forEach.call(ol.children,function(li,i){ li.querySelector('.num').textContent=(i+1)+'.'; }); document.getElementById('order').value=Array.prototype.map.call(ol.children,function(li){return li.dataset.id;}).join(','); }
  ol.addEventListener('dragstart',function(e){ drag=e.target.closest('li'); drag.classList.add('dragging'); e.dataTransfer.effectAllowed='move'; });
  ol.addEventListener('dragend',function(){ if(drag) drag.classList.remove('dragging'); drag=null; renum(); });
  ol.addEventListener('dragover',function(e){ e.preventDefault(); var li=e.target.closest('li'); if(!li||li===drag) return; var r=li.getBoundingClientRect(); ol.insertBefore(drag, (e.clientY-r.top)>r.height/2 ? li.nextSibling : li); });
  ol.addEventListener('click',function(e){ var b=e.target.closest('button'); if(!b) return; var li=b.closest('li');
    if(b.classList.contains('up')&&li.previousElementSibling) ol.insertBefore(li, li.previousElementSibling);
    if(b.classList.contains('down')&&li.nextElementSibling) ol.insertBefore(li.nextElementSibling, li); renum(); });
  renum();
})();
</script>`, { active: 'nurses' });
}

module.exports = { nameBoxes, setXero, xeroWord, showInv, setDoctors, setLists, nameParts, setExtraNames, askPanel, nurseContactsPage, testPage, backupPage, setAppUrl, videosPage, videoGrid, videoEmbed, hourlySheet, invoiceDocument, invoicesPage, feeNumber, CSS_VERSION, OFFICE_EMAIL, setUnread, notesPage, nurseOrderPage, bookingImportPage, importPage, firmsPage, firmEditPage, requestPage, requestThanks, requestGone, layout, loginPage, todayPage, bookingsPage, newBookingPage, bookingPage, nursesPage, nurseEditPage, notFound };
