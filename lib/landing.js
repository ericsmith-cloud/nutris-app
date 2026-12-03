// Public front page: what law firms see before they sign in.
const { STATES, STATE_NAMES, esc } = require('./util');

// Headline numbers. Change these when they grow.
const STATS = { dmes: 25000, revenue: 3000000, since: 2010 };
const PHONE = '661-362-8333';

function landingPage({ token, cssVersion, officeEmail }) {
  const year = new Date().getFullYear();
  const stateOpts = STATES.filter((s) => s !== 'INTL').map((s) => `<option value="${s}">${STATE_NAMES[s]}</option>`).join('') + '<option value="INTL">International (outside the U.S.)</option>';
  const fileAsk = (key, label) => `<div class="lp-file"><span>${label}</span>
      <input type="file" name="${key}_file" accept=".pdf,.doc,.docx,.jpg,.jpeg,.png,.heic,.tif,.tiff">
      <input type="hidden" name="${key}_status" value="Don't have it yet"></div>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Nutris Legal Nurse Consultants · Book a DME nurse</title>
<meta name="description" content="Nutris Legal Nurse Consultants: nurse observers for defense medical exams in all 50 states and internationally since ${STATS.since}. Book a nurse in about a minute.">
<link rel="icon" href="/favicon-32.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><link rel="manifest" href="/manifest.webmanifest">
<meta name="theme-color" content="#0B1720">
<link rel="stylesheet" href="/style.css?v=${cssVersion}">
</head><body class="lp">
<header class="lp-top"><div class="lp-wrap lp-topin">
  <a href="/" class="lp-logo"><img src="/logo.png" alt="Nutris" width="162" height="60"></a>
  <nav class="lp-nav">
    <a href="#how">How it works</a><a href="#eric">Meet Eric</a><a href="#states">Where we work</a><a href="#contact">Contact</a>
  </nav>
  <div class="lp-actions"><a class="lp-phone" href="tel:${PHONE.replace(/\D/g, '')}">${PHONE}</a>
    <details class="lp-signin"><summary>Sign in</summary><div><a href="/login">Nutris office</a><a href="/nurse/login">Nurses</a></div></details></div>
</div></header>

<section class="lp-hero"><div class="lp-wrap lp-heroin">
  <div class="lp-left">
    <p class="lp-eyebrow">The Premier DME Authority since ${STATS.since} · All 50 states + International</p>
    <div class="lp-stat"><span class="lp-big" data-count="${STATS.dmes}" data-suffix="+">${STATS.dmes.toLocaleString('en-US')}+</span>
      <span class="lp-label">DMEs COVERED SINCE WE OPENED</span></div>
    <div class="lp-stat lp-stat2"><span class="lp-big" data-count="${STATS.revenue}" data-prefix="$">$${STATS.revenue.toLocaleString('en-US')}</span>
      <span class="lp-label">IN REVENUE THIS YEAR, AND CLIMBING</span></div>
    <h1 class="lp-h1">A certified nurse at your client's <u>defense medical exam</u>. Booked in about a minute.</h1>
    <a href="#eric" class="lp-video">
      <div class="lp-dots"></div>
      <div class="lp-play" aria-hidden="true">▶</div>
      <div class="lp-vcap"><strong>Eric Smith, Owner</strong><span>Why every DME needs a nurse in the room</span></div>
    </a>
  </div>

  <form class="lp-form" method="post" action="/r/${esc(token)}" enctype="multipart/form-data">
    <h2>Book a DME nurse.</h2>
    <p class="lp-sub">No account needed. We confirm your nurse fast.</p>
    <div class="lp-grid">
      <input name="law_firm" placeholder="Law firm *" required>
      <input name="requested_by" placeholder="Your name *" required>
      <input type="email" name="requested_email" placeholder="Your email *" required class="lp-span">
      <input name="client_name" placeholder="Client name *" required>
      <input type="tel" name="client_phone" placeholder="Client phone *" required>
      <label class="lp-lbl">Exam date *<input type="date" name="dme_date" required></label>
      <label class="lp-lbl">Exam time *<input type="time" name="dme_time" required></label>
      <input name="address" placeholder="Exam street address *" required class="lp-span">
      <input name="city" placeholder="City *" required>
      <select name="state" required><option value="">State *</option>${stateOpts}</select>
      <input name="doctor" placeholder="Doctor" class="lp-span">
    </div>
    <details class="lp-more"><summary>Attach the demand or response letter (optional)</summary>
      ${fileAsk('demand', 'Demand letter / exam notice')}
      ${fileAsk('response', 'Response / objection letter')}
      <p class="lp-fine">No file yet? Skip it. We'll remind you before the exam.</p>
    </details>
    <textarea name="notes" rows="3" placeholder="Anything we should know? Interpreter, language, special instructions"></textarea>
    <input name="website" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">
    <button class="lp-btn">Request a nurse</button>
    <p class="lp-fine">By sending this form you agree Nutris may contact you and your client about this exam by phone, text or email. Questions? Call <a href="tel:${PHONE.replace(/\D/g, '')}">${PHONE}</a>.</p>
  </form>
</div></section>

<section class="lp-band"><div class="lp-wrap lp-bandin">
  <div><strong>${STATS.dmes.toLocaleString('en-US')}+</strong><span>DMEs covered</span></div>
  <div><strong>${year - STATS.since}+ years</strong><span>in business since ${STATS.since}</span></div>
  <div><strong>All 50 states</strong><span>plus International</span></div>
  <div><strong>Report + audio</strong><span>after every exam</span></div>
</div></section>

<section id="how" class="lp-sec"><div class="lp-wrap">
  <h2 class="lp-h2">How it works</h2>
  <div class="lp-steps">
    <div class="lp-step"><b>1</b><h3>Send the request</h3><p>Fill in the form above with the client, the exam date, time and place. Attach the letters if you have them.</p></div>
    <div class="lp-step"><b>2</b><h3>We assign your nurse</h3><p>A Nutris nurse in your client's state is confirmed and calls your client before the exam to prepare them.</p></div>
    <div class="lp-step"><b>3</b><h3>Get the report</h3><p>Your nurse attends the exam, takes notes and records audio, then you receive the summary and recording.</p></div>
  </div>
</div></section>

<section id="eric" class="lp-sec lp-eric"><div class="lp-wrap lp-ericin">
  <div class="lp-portrait"><div class="lp-initials">ES</div><div class="lp-vsoon">Video message coming soon</div></div>
  <div>
    <p class="lp-eyebrow dark">A word from the owner</p>
    <h2 class="lp-h2">Meet Eric Smith</h2>
    <p class="lp-quote">"A defense medical exam is the other side's doctor examining your client. What happens in that room can shape the whole case, and your client shouldn't walk in alone."</p>
    <p>At Nutris, a certified nurse goes with your client. She makes sure the exam stays within what was agreed, notes what was asked and done, records the audio, and gives you a clear summary afterward, so you have an accurate record instead of relying on memory.</p>
    <p>We've covered more than ${STATS.dmes.toLocaleString('en-US')} DMEs since ${STATS.since}, in all 50 states and internationally. Send us the details and we handle the rest.</p>
    <a class="lp-btn inline" href="#top" onclick="document.querySelector('.lp-form input').focus();return false;">Book a nurse</a>
  </div>
</div></section>

<section id="states" class="lp-sec lp-where"><div class="lp-wrap lp-center">
  <p class="lp-eyebrow dark">Where we work</p>
  <h2 class="lp-h2">All 50 states and International.</h2>
  <p class="lp-wheresub">Wherever your client's exam is, anywhere in the U.S. or abroad, Nutris can send a certified nurse.</p>
  <div class="lp-where-row"><span>United States · all 50 states</span><span>International</span></div>
</div></section>

<footer id="contact" class="lp-foot"><div class="lp-wrap lp-footin">
  <img src="/logo.png" alt="Nutris" width="135" height="50">
  <div><strong>Nutris Legal Nurse Consultants</strong><br>The Premier DME Authority since ${STATS.since}</div>
  <div><a href="tel:${PHONE.replace(/\D/g, '')}">${PHONE}</a><br><a href="mailto:${esc(officeEmail)}">${esc(officeEmail)}</a></div>
  <div><a href="/login">Office sign in</a><br><a href="/nurse/login">Nurse sign in</a></div>
</div></footer>

<script>
(function(){
  var els=document.querySelectorAll('[data-count]');
  if(!('IntersectionObserver' in window)||window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  els.forEach(function(el){
    var end=+el.dataset.count,pre=el.dataset.prefix||'',suf=el.dataset.suffix||'',t0=null;
    function step(t){if(!t0)t0=t;var p=Math.min(1,(t-t0)/1600),v=Math.round(end*(1-Math.pow(1-p,3)));
      el.textContent=pre+v.toLocaleString('en-US')+suf;if(p<1)requestAnimationFrame(step);}
    el.textContent=pre+'0'+suf;requestAnimationFrame(step);
  });
  var d=document.querySelector('input[name=dme_date]');if(d){d.min=new Date(Date.now()-new Date().getTimezoneOffset()*6e4).toISOString().slice(0,10);}
})();
</script>
</body></html>`;
}

module.exports = { landingPage };
