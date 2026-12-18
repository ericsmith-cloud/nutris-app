// Help chat: a small FAQ assistant for each audience (public / law firm / nurse / office).
// Works without AI by matching the question to FAQ answers. If ANTHROPIC_API_KEY is set on Render,
// answers come from Claude, which sees ONLY the FAQ below and the question: never bookings, names or client data.
const OFFICE = process.env.OFFICE_EMAIL || 'WeDoDMEs@nutrisconsulting.com';
const PHONE = '1-833-WE-DO-DME’s (1-833-933-6363)';
const CALL = `For anything about a specific exam, pricing or a change, call ${PHONE} or email ${OFFICE}.`;

const FAQ = {
  firm: [
    ['How do I book a nurse?', 'Fill in the "Book a DME nurse" form on the home page, or sign in to your Nutris account and press "+ Book a nurse". It takes about a minute. You get a confirmation email right away.', 'book request schedule form new exam nurse order'],
    ['What information do you need?', 'Your firm and contact details, the client\'s name and phone, the exam date, time and address, and the doctor if you know it. Please also send the demand letter (exam notice) and the response/objection letter.', 'information info details need required fields'],
    ['How do I send the demand or response letter?', 'Attach it on the booking form, upload it on the booking in your Nutris account ("Letters and files"), or reply to our email with it attached.', 'demand response letter objection notice upload attach send document'],
    ['Do I need an account?', 'No. Anyone can book from the home page. A free account lets you book faster, see every exam and its status, see your nurse, and upload letters.', 'account need required sign up'],
    ['How do I create an account?', `The Nutris office makes every account. Call ${PHONE} or email ${OFFICE} and we will email you a login with a temporary password. You choose your own password the first time you sign in. You can book from the home page without an account.`, 'create account register sign up signup approve'],
    ['How do I know my nurse is confirmed?', 'You get an email when a nurse is assigned, and your booking in your account changes to "Nurse confirmed" with the nurse\'s first name.', 'confirmed confirm assigned nurse status know'],
    ['How do I change or cancel an exam?', `Please call ${PHONE} or email ${OFFICE} and we will update it.`, 'change cancel reschedule move update date time'],
    ['What does the Nutris nurse do?', 'A certified nurse goes with your client to the defense medical exam, calls the client beforehand to prepare them, takes notes, records audio, and sends a summary afterward.', 'what does nurse do service observer dme defense medical exam'],
    ['Where do I see my bookings?', 'Sign in to your Nutris account (Sign in, Law firms). "My bookings" lists every upcoming and past exam with its status, your nurse and any letters still needed.', 'see bookings exams status history my list track'],
    ['Where do you work?', 'All 50 states and international.', 'where states area location international cover'],
    ['How much does it cost?', `Please contact the office for pricing: ${PHONE} or ${OFFICE}.`, 'cost price fee how much pricing rate'],
    ['Will I get text messages?', 'Only if you tick the text box when booking. Reply STOP anytime to stop, HELP for help.', 'text sms message stop phone'],
    ['I forgot my password', `Call ${PHONE} and we will reset it for you.`, 'forgot password reset login sign in locked'],
  ],
  nurse: [
    ['How do I get my login?', 'The Nutris office creates it and gives you a temporary password by text or email. Sign in with your email and that password, then choose your own password. If it expired, ask the office for a new one.', 'login account sign up create get temporary password first time'],
    ['Where do I see my exams?', 'Tap "My exams". You only see exams assigned to you, with the time, address and directions, client phone and email, doctor, office instructions and letters.', 'see exams schedule appointments where list my'],
    ['How do I mark the prep call done?', 'Open the exam and tap "Mark prep call done" after you have called the client.', 'prep call done mark client called'],
    ['How do I upload my summary and audio?', 'Open the exam, scroll to the upload section, pick Summary or Audio, choose the file and upload. Phone recordings (m4a, mp3, wav) work.', 'upload summary audio recording file report'],
    ['How do I send a note to the office?', 'Open the exam and use "Notes to Nutris". The office sees it right away and can reply; replies show in your Notes tab.', 'note message office send tell'],
    ['How do I add time off?', 'Tap "Time off", pick the dates and save. The office will not offer you exams on those days.', 'time off away vacation unavailable days'],
    ['How do I get directions?', 'Open the exam and tap the address; it opens in your maps app.', 'directions map address navigate'],
    ['An exam is missing or wrong', `Call the office at ${PHONE} or send a note on any exam.`, 'missing wrong not showing error'],
    ['I forgot my password', `Call ${PHONE} and the office will send you a new link.`, 'forgot password reset login'],
  ],
  office: [
    ['How do I assign a nurse?', 'Open the booking. Under "Nurse", nurses for that state are listed in your priority order (owed exams for the month first; away nurses at the bottom). Press "Assign".', 'assign nurse pick dispatch choose'],
    ['How do I email the client, nurse and law firm?', 'On the booking, press "✉ Email everyone". Each person gets their own email with the exam details and anything still missing.', 'email everyone client nurse firm coordinate send all'],
    ['How do I chase missing letters?', 'On the booking, "What\'s still needed" lists what is missing. Press "Remind law firm", check the message and press Send.', 'missing letters chase remind demand response documents'],
    ['How do I approve a new account?', 'New law firm and nurse accounts show in "New accounts to approve" on Today and Law firms. Pick the firm or nurse it belongs to and press Approve.', 'approve account new signup firm nurse'],
    ['How do I turn on automatic messages?', 'Go to Messages. Turn on the master switch and keep Test mode on first: everything goes to the office inbox so you can check it. Only bookings added after switching on get automatic messages.', 'automatic messages automation reminders turn on'],
    ['How do I change nurse priority?', 'Nurses page, then "Priority order" for a state. Drag or use the arrows, then save.', 'priority order rank nurses state'],
    ['How do I add a nurse\'s time off?', 'Open the nurse and use the Time off section. Nurses can also add their own in their app.', 'time off nurse away'],
    ['How do I paste bookings from the spreadsheet?', 'Bookings, then "Paste from spreadsheet". Copy rows from the sheet including the header row, preview, then add. Rows already in the app are skipped.', 'paste import spreadsheet sheet excel copy'],
    ['How do I use the calendar?', 'On Today, switch between Month, Week and Day. Click a day to open it in Day view; use the nurse and state filters.', 'calendar month week day view'],
    ['Where are all the emails?', 'Law firms, then "Emails" lists every email and text the app sent or saved.', 'emails sent outbox log texts'],
  ],
};
FAQ.public = FAQ.firm;

const GREET = {
  public: 'Hi! I can help with booking a nurse, letters, accounts and more.',
  firm: 'Hi! Ask me about booking, letters, your account or exam status.',
  nurse: 'Hi! Ask me about your exams, prep calls, uploads or time off.',
  office: 'Hi! Ask me how to do anything in the office app.',
};

const STOP = new Set('what whats how does can the and for you your are with this that have where when who why will would should could there their about into from get got any our out was were not but all its it\'s hey please thanks thank need want know tell help'.split(' '));
const words = (s) => String(s).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));

function matchFaq(aud, q) {
  const list = FAQ[aud] || FAQ.public;
  const qw = words(q);
  let best = null, bestScore = 0;
  list.forEach(([question, answer, keys]) => {
    const pool = new Set([...words(question), ...words(keys)]);
    const score = qw.reduce((n, w) => n + (pool.has(w) ? 1 : [...pool].some((p) => p.startsWith(w) || w.startsWith(p)) ? 0.5 : 0), 0);
    if (score > bestScore) { bestScore = score; best = { question, answer }; }
  });
  return bestScore >= 1 ? best : null;
}

async function askAi(aud, q, history) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return null;
  const list = FAQ[aud] || FAQ.public;
  const system = `You are the help assistant inside the Nutris Legal Nurse Consultants app. You are talking to a ${aud === 'office' ? 'Nutris office staff member' : aud === 'nurse' ? 'Nutris nurse' : 'law firm user'}.
Answer ONLY from the FAQ below, in 1-3 short, friendly sentences. If the FAQ does not cover it, say you are not sure and give the office contact. Never invent prices, policies, dates or exam details. You cannot see any bookings, accounts or client information; never ask for personal or medical details. No legal or medical advice. ${CALL}

FAQ:
${list.map(([qq, a]) => `Q: ${qq}\nA: ${a}`).join('\n\n')}`;
  const messages = [...history.slice(-6).map((m) => ({ role: m.role === 'bot' ? 'assistant' : 'user', content: String(m.text).slice(0, 600) })), { role: 'user', content: q }];
  while (messages.length && messages[0].role !== 'user') messages.shift();
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: process.env.HELP_MODEL || 'claude-haiku-5-5', max_tokens: 300, system, messages }),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) return null;
    const j = await r.json();
    return (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('').trim() || null;
  } catch (e) { return null; }
}

async function answer(aud, q, history = []) {
  aud = FAQ[aud] ? aud : 'public';
  const ai = await askAi(aud, q, history);
  if (ai) return { answer: ai, ai: true };
  const m = matchFaq(aud, q);
  return m ? { answer: m.answer, matched: m.question } : { answer: `I'm not sure about that one. ${CALL}` };
}

function suggestions(aud) { return (FAQ[aud] || FAQ.public).slice(0, 5).map((x) => x[0]); }

// The floating Help bubble. Drop into any page: helpWidget('firm').
function helpWidget(aud) {
  aud = FAQ[aud] ? aud : 'public';
  const chips = (FAQ[aud]).map((x) => x[0]);
  return `<div class="hw" data-aud="${aud}">
<button class="hw-open" type="button" aria-label="Open help chat" aria-expanded="false"><span aria-hidden="true">?</span> Help</button>
<section class="hw-panel" role="dialog" aria-label="Nutris help" hidden>
  <header><img src="/apple-touch-icon.png" alt="" width="28" height="28"><div><strong>Nutris Help</strong><em>Quick answers, any time</em></div><button class="hw-x" type="button" aria-label="Close help">×</button></header>
  <div class="hw-log" aria-live="polite"><div class="hw-msg bot">${GREET[aud]}</div></div>
  <div class="hw-chips">${chips.slice(0, 5).map((c) => `<button type="button" class="hw-chip">${c.replace(/</g, '&lt;')}</button>`).join('')}</div>
  <form class="hw-form"><input name="q" maxlength="400" autocomplete="off" placeholder="Type a question…" aria-label="Your question"><button aria-label="Send">➤</button></form>
  <p class="hw-foot">Can't see jobs or personal info. Need a person? <a href="tel:+18339336363">1-833-WE-DO-DME’s</a></p>
</section></div>
<script>(function(){var w=document.currentScript.previousElementSibling,o=w.querySelector('.hw-open'),p=w.querySelector('.hw-panel'),log=w.querySelector('.hw-log'),f=w.querySelector('.hw-form'),inp=f.q,hist=[];
function add(t,who){var d=document.createElement('div');d.className='hw-msg '+who;d.textContent=t;log.appendChild(d);log.scrollTop=log.scrollHeight;return d;}
function toggle(v){p.hidden=!v;o.setAttribute('aria-expanded',v);w.classList.toggle('open',v);if(v)inp.focus();}
o.onclick=function(){toggle(p.hidden);};w.querySelector('.hw-x').onclick=function(){toggle(false);o.focus();};
document.addEventListener('keydown',function(e){if(e.key==='Escape'&&!p.hidden){toggle(false);o.focus();}});
function ask(q){q=q.trim();if(!q)return;add(q,'me');var t=add('…','bot typing');
fetch('/help/ask',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({aud:w.dataset.aud,q:q,history:hist})})
.then(function(r){return r.json();}).then(function(j){t.classList.remove('typing');t.textContent=j.answer||'Sorry, something went wrong.';hist.push({role:'me',text:q},{role:'bot',text:t.textContent});})
.catch(function(){t.classList.remove('typing');t.textContent='Sorry, I could not connect. Call 1-833-WE-DO-DME’s.';});}
f.onsubmit=function(e){e.preventDefault();ask(inp.value);inp.value='';};
w.querySelectorAll('.hw-chip').forEach(function(c){c.onclick=function(){ask(c.textContent);};});})();</script>`;
}

module.exports = { answer, suggestions, helpWidget, FAQ };
