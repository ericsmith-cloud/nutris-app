// Public front page: what law firms see before they sign in.
const { STATES, STATE_NAMES, esc } = require('./util');
const { usMapSvg } = require('./usmap');
const { smsConsentText } = require('./legal');

// Headline numbers. Change these when they grow.
const STATS = { dmes: 25000, since: 2010 };
const PHONE = '1-833-WE-DO-DME’s';
const PHONE_TEL = '+18339336363'; // 1-833-WE-DO-DME(S) on a keypad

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
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png?v=2"><link rel="icon" type="image/png" sizes="96x96" href="/favicon-96.png?v=2"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><link rel="manifest" href="/manifest.webmanifest">
<meta name="theme-color" content="#0B1720">
<link rel="stylesheet" href="/style.css?v=${cssVersion}">
</head><body class="lp">
<header class="lp-top"><div class="lp-wrap lp-topin">
  <a href="/" class="lp-logo"><img src="/logo.png" alt="Nutris" width="162" height="60"></a>
  <nav class="lp-nav">
    <a href="#account">Your account</a><a href="#how">How it works</a><a href="#eric">Meet Eric</a><a href="#states">Where we work</a><a href="#contact">Contact</a>
  </nav>
  <div class="lp-actions"><a class="lp-phone" href="tel:${PHONE_TEL}">${PHONE}</a>
    <details class="lp-signin"><summary>Sign in</summary><div><a href="/firm/login">Law firms</a><a href="/nurse/login">Nurses</a><a href="/login">Nutris office</a></div></details></div>
</div></header>

<div class="lp-welcome"><div class="lp-wrap">Glad you found the Nutris app. Looking for our main website? <a href="https://nutrisconsulting.com" target="_blank" rel="noopener">Visit nutrisconsulting.com</a></div></div>

<section class="lp-hero"><div class="lp-wrap lp-heroin">
  <div class="lp-left">
    <p class="lp-eyebrow">The Premier DME Authority since ${STATS.since} · All 50 states + International</p>
    <div class="lp-stat"><span class="lp-big" data-count="${STATS.dmes}" data-suffix="+">${STATS.dmes.toLocaleString('en-US')}+</span>
      <span class="lp-label">DMEs COVERED SINCE WE OPENED</span></div>
    <h1 class="lp-h1">A certified nurse at your client's <u>defense medical exam</u>. Booked in about a minute.</h1>
    <div class="lp-video lp-mapcard">
      ${usMapSvg()}
      <div class="lp-mapfoot">
        <div class="lp-mapcap"><strong><span class="lp-live"></span>Nutris nurses at DMEs across America</strong><span>All 50 states and international</span></div>
        <a href="#eric" class="lp-eric-pill"><span class="lp-mini-play" aria-hidden="true">▶</span><span><strong>Eric Smith, Owner</strong><em>Why every DME needs a nurse in the room</em></span></a>
      </div>
    </div>
  </div>

  <form class="lp-form" method="post" action="/r/${esc(token)}" enctype="multipart/form-data">
    <h2>Book a DME nurse.</h2>
    <p class="lp-sub">No account needed. We confirm your nurse fast.</p>
    <div class="lp-grid">
      <input name="law_firm" placeholder="Law firm *" required>
      <input name="requested_by_first" placeholder="Your first name *" required autocomplete="given-name">
      <input name="requested_by_last" placeholder="Your last name *" required autocomplete="family-name">
      <input type="email" name="requested_email" placeholder="Your email *" required>
      <input type="tel" name="requested_phone" placeholder="Your mobile (for text updates)">
      <input name="client_first" placeholder="Client first name *" required autocomplete="off">
      <input name="client_last" placeholder="Client last name *" required autocomplete="off">
      <input class="lp-span" type="tel" name="client_phone" placeholder="Client phone (required later)" autocomplete="off">
      <label class="lp-lbl lp-span">Client's preferred language<select name="language"><option value="">English</option><option value="Spanish">Spanish</option><option value="American Sign Language">American Sign Language</option><option value="Arabic">Arabic</option><option value="Armenian">Armenian</option><option value="Cantonese">Cantonese</option><option value="Farsi">Farsi</option><option value="Hindi">Hindi</option><option value="Japanese">Japanese</option><option value="Korean">Korean</option><option value="Mandarin">Mandarin</option><option value="Portuguese">Portuguese</option><option value="Punjabi">Punjabi</option><option value="Russian">Russian</option><option value="Tagalog">Tagalog</option><option value="Vietnamese">Vietnamese</option><option value="Other">Other (tell us in the notes)</option></select></label>
      <label class="lp-lbl">Exam date *<input type="date" name="dme_date" required></label>
      <label class="lp-lbl">Exam time *<input type="time" name="dme_time" required></label>
      <input name="address" placeholder="Exam street address *" required class="lp-span">
      <input name="city" placeholder="City *" required>
      <select name="state" required><option value="">State *</option>${stateOpts}</select>
      <input name="zip" placeholder="ZIP code *" required inputmode="numeric" maxlength="10" autocomplete="postal-code">
      <input name="doctor" placeholder="Doctor">
    </div>
    <details class="lp-more"><summary>Attach the demand or response letter (optional)</summary>
      ${fileAsk('demand', 'Demand letter / exam notice')}
      ${fileAsk('response', 'Response / objection letter')}
      <p class="lp-fine">No file yet? Skip it. We'll remind you before the exam.</p>
    </details>
    <textarea name="notes" rows="3" placeholder="Anything we should know? Interpreter, language, special instructions"></textarea>
    <input name="website" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">
    <label class="lp-sms"><input type="checkbox" name="sms_consent" value="1"> <span>${esc(smsConsentText)} See our <a href="/terms" target="_blank">Terms</a> and <a href="/privacy" target="_blank">Privacy Policy</a>.</span></label>
    <p class="lp-fast"><span aria-hidden="true">⚡</span> Request your nurse for a DME in seconds</p>
    <button class="lp-btn">Request a nurse</button>
    <p class="lp-have">Have an account? <a href="/firm/login">Sign in</a></p>
    <p class="lp-fine">By sending this form you agree Nutris may contact you and your client about this exam by phone or email. Texts are sent only if you tick the box above. <a href="/terms">Terms</a> · <a href="/privacy">Privacy Policy</a>. Questions? Call <a href="tel:${PHONE_TEL}">${PHONE}</a>.</p>
  </form>
</div></section>

<section class="lp-band"><div class="lp-wrap lp-bandin">
  <div><strong>${STATS.dmes.toLocaleString('en-US')}+</strong><span>DMEs covered</span></div>
  <div><strong>${year - STATS.since}+ years</strong><span>in business since ${STATS.since}</span></div>
  <div><strong>All 50 states</strong><span>plus International</span></div>
  <div><strong>Report + audio</strong><span>after every exam</span></div>
</div></section>

<section id="account" class="lp-sec lp-acct"><div class="lp-wrap">
  <h2 class="lp-h2">Your Nutris account</h2>
  <p class="lp-center muted lp-acctsub">After your first request you'll get an email from ${esc(officeEmail)} confirming we're on it. The Nutris office sets up your account and sends you your login.</p>
  <div class="lp-acctgrid">
    <div class="lp-acctcard">
      <span class="lp-tag">Law firms</span>
      <h3>Book and track every DME</h3>
      <ul><li>Book a nurse in seconds, no retyping</li><li>See each exam's status and your nurse</li><li>Upload demand and response letters</li><li>Your full history in one place</li></ul>
      <div class="lp-acctbtns"><a class="lp-btn inline" href="/firm/login">Law firm sign in</a></div>
      <p class="lp-acctnote">Your login comes from the Nutris office. First time? Use the temporary password we sent you, then choose your own.</p>
    </div>
    <div class="lp-acctcard nurse">
      <span class="lp-tag">Nurses</span>
      <h3>Your schedule, on your phone</h3>
      <ul><li>Only the exams assigned to you</li><li>Client phone and email, address and directions</li><li>Office instructions and letters</li><li>Send your notes, summary and audio</li></ul>
      <div class="lp-acctbtns"><a class="lp-btn inline" href="/nurse/login">Nurse sign in</a></div>
      <p class="lp-acctnote">Your login comes from the Nutris office. First time? Use the temporary password we sent you, then choose your own.</p>
    </div>
  </div>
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
  <div><a href="tel:${PHONE_TEL}">${PHONE}</a><br><a href="mailto:${esc(officeEmail)}">${esc(officeEmail)}</a><br><a href="https://nutrisconsulting.com" target="_blank" rel="noopener">nutrisconsulting.com</a></div>
  <div><a href="/firm/login">Law firm sign in</a><br><a href="/nurse/login">Nurse sign in</a><br><a href="/login">Office sign in</a></div>
  <div><a href="/privacy">Privacy Policy</a><br><a href="/terms">Terms of Service</a></div>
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
  // Live dots: after the first wave, new exams keep popping up (mostly around cities) until hundreds glow at once.
  (function(){
    var svg=document.querySelector('.usmap'); if(!svg)return;
    var gd=(svg.querySelector('#usG')||{}).getAttribute&&svg.querySelector('#usG').getAttribute('d')||'';
    var land=[],m,re=/M(-?[0-9]+) ([0-9]+)h0/g; while((m=re.exec(gd)))land.push([+m[1],+m[2]]);
    var seeds=[].map.call(svg.querySelectorAll('.usg'),function(g){var t=/translate[(]([-0-9.]+) ([-0-9.]+)[)]/.exec(g.getAttribute('transform'));return t?[+t[1],+t[2]]:null;}).filter(Boolean);
    if(!land.length||!seeds.length)return;
    var NS='http://www.w3.org/2000/svg',live=[],MAX=460,visible=true,started=false;
    function near(x,y){var best=null,bd=1e9;for(var i=0;i<land.length;i++){var dx=land[i][0]-x,dy=land[i][1]-y,d=dx*dx+dy*dy;if(d<bd){bd=d;best=land[i];}}return best;}
    function g(){return (Math.random()+Math.random()+Math.random()-1.5)/1.5;}
    function spawn(){
      var p;
      if(Math.random()<.72){var s0=seeds[(Math.random()*seeds.length)|0];p=near(s0[0]+g()*40,s0[1]+g()*28);}else{p=land[(Math.random()*land.length)|0];}
      var el=document.createElementNS(NS,'g');el.setAttribute('class','usg live');el.setAttribute('transform','translate('+(p[0]+(Math.random()*6-3)).toFixed(1)+' '+(p[1]+(Math.random()*6-3)).toFixed(1)+')');
      el.innerHTML='<circle class="lhalo" r="7"/><circle class="usring" r="3"/><circle class="ldot" r="2.8"/>';
      svg.appendChild(el);live.push(el);
      if(live.length>MAX){var old=live.shift();old.classList.add('out');setTimeout(function(){old.remove();},900);}
    }
    function tick(){ if(visible&&!document.hidden){spawn(); if(live.length<140&&Math.random()<.5)spawn();}
      setTimeout(tick, live.length<140?160:live.length<300?380:700); }
    var io=new IntersectionObserver(function(e){visible=e[0].isIntersecting;});io.observe(svg);
    setTimeout(function(){if(!started){started=true;tick();}}, 14500);
  })();
  var m3=document.querySelector('[data-us3d]');
  if(m3&&window.matchMedia('(hover: hover)').matches){var card=m3.closest('.lp-mapcard');
    card.addEventListener('mousemove',function(e){var r=card.getBoundingClientRect(),x=(e.clientX-r.left)/r.width-.5,y=(e.clientY-r.top)/r.height-.5;
      m3.style.setProperty('--rx',(-y*14).toFixed(2)+'deg');m3.style.setProperty('--ry',(x*12).toFixed(2)+'deg');});
    card.addEventListener('mouseleave',function(){m3.style.setProperty('--rx','0deg');m3.style.setProperty('--ry','0deg');});}
  var d=document.querySelector('input[name=dme_date]');if(d){d.min=new Date(Date.now()-new Date().getTimezoneOffset()*6e4).toISOString().slice(0,10);}
})();
</script>
${require('./help').helpWidget('public')}
<script src="/addr.js" defer></script></body></html>`;
}

module.exports = { landingPage };
