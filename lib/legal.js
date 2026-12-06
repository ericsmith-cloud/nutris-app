// Public Privacy Policy and Terms of Service pages (/privacy, /terms).
// Written to cover what carriers and Twilio check for text messaging. Have the owner review before relying on them.
const UPDATED = 'December 5, 2026';
const PHONE = '1-833-WE-DO-DME’s (1-833-933-6363)';

function page(title, body, cssVersion, officeEmail) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Nutris Legal Nurse Consultants</title><link rel="icon" href="/favicon-32.png"><link rel="stylesheet" href="/style.css?v=${cssVersion}"></head>
<body class="legal"><header class="lp-top"><div class="lp-wrap lp-topin"><a href="/" class="lp-logo"><img src="/logo.png" alt="Nutris" width="162" height="60"></a>
<nav class="legalnav"><a href="/privacy">Privacy Policy</a><a href="/terms">Terms of Service</a><a href="/">Home</a></nav></div></header>
<main class="legalbody"><h1>${title}</h1><p class="muted">Last updated ${UPDATED}</p>${body.replace(/OFFICE_EMAIL/g, officeEmail)}</main>
<footer class="lp-foot"><div class="lp-wrap"><strong>Nutris Legal Nurse Consultants</strong> · ${PHONE} · <a href="mailto:${officeEmail}">${officeEmail}</a></div></footer></body></html>`;
}

const SMS_TERMS = `
<h2>Text messages (SMS)</h2>
<p><strong>Program:</strong> Nutris Legal Nurse Consultants sends text messages about defense medical exams (DMEs) that Nutris has been asked to cover: exam date, time and place reminders, the nurse assigned, documents still needed, and nurse scheduling and prep-call reminders. Nutris does not send marketing texts.</p>
<p><strong>Who receives them:</strong> only people who agreed to receive them: law-firm staff who check the text box when booking, nurses who opt in to their Nutris account, and clients who agree when Nutris or their nurse asks.</p>
<p><strong>How often:</strong> message frequency varies, usually a few messages per exam.</p>
<p><strong>Cost:</strong> message and data rates may apply. Nutris does not charge for texts.</p>
<p><strong>Stop or get help:</strong> reply <strong>STOP</strong> to any message to stop receiving texts, and you will get one message confirming you are unsubscribed. Reply <strong>HELP</strong> for help, or contact us at ${PHONE} or OFFICE_EMAIL.</p>
<p><strong>Carriers:</strong> mobile carriers are not liable for delayed or undelivered messages.</p>
<p>Agreeing to receive texts is not required to book an exam or use Nutris services.</p>`;

const PRIVACY = `
<p>This policy explains what information Nutris Legal Nurse Consultants ("Nutris", "we") collects through its website and app, how we use it, and the choices you have.</p>
<h2>Information we collect</h2>
<ul>
<li><strong>Booking information</strong> sent by law firms: firm and contact names, email and phone, the client's name, phone and email, exam date, time, address and doctor, and documents such as demand and response letters.</li>
<li><strong>Account information</strong> for law firms and nurses: name, email, phone, state, and a securely stored password.</li>
<li><strong>Exam records</strong> from nurses: notes, summaries and audio recordings of exams.</li>
<li><strong>Text-message consent</strong>: whether and when a person agreed to receive texts.</li>
<li><strong>Basic technical data</strong> needed to run the site, such as sign-in cookies and the address a request came from (used to block abuse).</li>
</ul>
<h2>How we use it</h2>
<p>To schedule nurses for exams, contact law firms, nurses and clients about those exams by email, phone or text, deliver exam summaries and recordings to the requesting firm, keep business and billing records, and keep the service secure.</p>
<h2>Who we share it with</h2>
<p>We share booking details only as needed to provide the service: with the nurse assigned to an exam, with the requesting law firm, and with service providers who host our app, store files, and send our emails and texts on our behalf. We do not sell personal information.</p>
<p><strong>No mobile information will be shared with third parties or affiliates for marketing or promotional purposes. Information sharing to subcontractors in support services, such as customer service, is permitted. All other use case categories exclude text messaging originator opt-in data and consent; this information will not be shared with any third parties.</strong></p>
<h2>How long we keep it</h2>
<p>We keep booking and exam records as long as needed for the case and for legal, billing and business purposes, then delete or archive them securely.</p>
<h2>Security</h2>
<p>Information is sent over encrypted connections (HTTPS). Passwords are stored in hashed form. Access to booking records is limited to Nutris staff, the assigned nurse, and the requesting law firm.</p>
<h2>Your choices</h2>
<p>Reply STOP to any text to stop texts. To see, correct or delete your information, contact us at OFFICE_EMAIL or ${PHONE}.</p>
${SMS_TERMS}
<h2>Changes and contact</h2>
<p>We may update this policy; the date above shows the latest version. Questions: OFFICE_EMAIL or ${PHONE}.</p>`;

const TERMS = `
<p>These terms apply to the Nutris Legal Nurse Consultants ("Nutris") website and app, including booking requests, law-firm and nurse accounts, and text messages.</p>
<h2>The service</h2>
<p>Nutris provides certified nurse observers for defense medical exams. Law firms request a nurse through our booking form or their account; Nutris confirms the booking, assigns a nurse, and delivers the nurse's summary and recording after the exam.</p>
<h2>Accounts</h2>
<p>Law-firm and nurse accounts are approved by Nutris before they can see booking records. Keep your password private and tell us at once if you think someone else has used your account. Nutris may turn off an account that is misused.</p>
<h2>Booking requests</h2>
<p>Please send accurate exam details and the demand and response letters before the exam. A booking is confirmed when Nutris assigns a nurse. To change or cancel, call or email the office.</p>
<h2>Uploaded files</h2>
<p>Only upload documents you are allowed to share for the exam. Files are kept with the booking and shared only with Nutris staff and the assigned nurse.</p>
${SMS_TERMS}
<h2>Contact</h2>
<p>Nutris Legal Nurse Consultants · ${PHONE} · OFFICE_EMAIL. See also our <a href="/privacy">Privacy Policy</a>.</p>`;

module.exports = {
  privacyPage: (css, email) => page('Privacy Policy', PRIVACY, css, email),
  termsPage: (css, email) => page('Terms of Service', TERMS, css, email),
  // The consent wording shown next to every text opt-in box.
  smsConsentText: 'I agree to receive text messages from Nutris Legal Nurse Consultants about this exam. Message frequency varies. Message and data rates may apply. Reply STOP to opt out, HELP for help.',
};
