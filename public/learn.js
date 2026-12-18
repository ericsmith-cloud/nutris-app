// Job form: picking a known requester fills in their email, mobile and law firm (only into empty boxes).
(function () {
  var el = document.getElementById('reqdata'); if (!el) return;
  var people = []; try { people = JSON.parse(el.textContent || '[]'); } catch (e) { return; }
  var form = el.closest('form') || document; var low = function (s) { return String(s || '').trim().toLowerCase(); };
  function f(n) { return form.querySelector('[name="' + n + '"]'); }
  function put(n, v) { var x = f(n); if (x && v && !x.value.trim()) { x.value = v; x.classList.add('addrok'); setTimeout(function () { x.classList.remove('addrok'); }, 1600); } }
  function match(by, val) {
    var firm = low(f('law_firm') && f('law_firm').value), hits = people.filter(function (p) { return low(p[by]) === low(val); });
    if (!hits.length) return null;
    return hits.filter(function (p) { return firm && low(p.firm) === firm; })[0] || (hits.length === 1 ? hits[0] : null);
  }
  // The requester's name is two boxes. Picking a full name from the suggestions in the first box splits it across both.
  var first = f('requested_by_first'), last = f('requested_by_last'), em = f('requested_email');
  function fullName() { return ((first ? first.value : '') + ' ' + (last ? last.value : '')).replace(/ +/g, ' ').trim(); }
  function setName(name) {
    if (!first || !last || fullName()) return;
    var w = String(name || '').trim().split(' ').filter(Boolean); if (!w.length) return;
    first.value = w.length > 1 ? w.slice(0, -1).join(' ') : w[0]; last.value = w.length > 1 ? w[w.length - 1] : '';
  }
  function splitPicked(a, b) {
    if (!a || !b) return; var w = a.value.trim().split(' ').filter(Boolean);
    if (w.length > 1 && !b.value.trim() && people.some(function (p) { return low(p.name) === low(a.value); })) { a.value = w.slice(0, -1).join(' '); b.value = w[w.length - 1]; }
  }
  function known() { var p = match('name', fullName()); if (p) { put('requested_email', p.email); put('requested_phone', p.phone); put('law_firm', p.firm); } }
  if (first) first.addEventListener('change', function () { splitPicked(first, last); known(); });
  if (last) last.addEventListener('change', known);
  if (em) em.addEventListener('change', function () { var p = match('email', em.value); if (p) { setName(p.name); put('requested_phone', p.phone); put('law_firm', p.firm); } });
  // Same for the attorney: a full name picked from the list fills both boxes.
  var af = f('attorney_name_first'), al = f('attorney_name_last');
  if (af) af.addEventListener('change', function () { var w = af.value.trim().split(' ').filter(Boolean); if (w.length > 1 && al && !al.value.trim()) { af.value = w.slice(0, -1).join(' '); al.value = w[w.length - 1]; } });
})();

// Job form: fill the Fee from the usual price for the exam's ZIP code (or city), and keep the total up to date.
(function () {
  var fee = document.querySelector('form input[name="fee"]'); if (!fee) return;
  var form = fee.form, hint = document.getElementById('feehint'), total = document.getElementById('feetotal');
  function f(n) { return form.querySelector('[name="' + n + '"]'); }
  function val(n) { var x = f(n); return x ? x.value.trim() : ''; }
  function money(n) { return '$' + Number(n).toLocaleString('en-US'); }
  function sum() {
    var t = parseFloat(String(fee.value).replace(/[^0-9.]/g, '')) || 0;
    for (var i = 0; i < 6; i++) { var a = f('extra_amount_' + i); if (a) t += parseFloat(String(a.value).replace(/[^0-9.-]/g, '')) || 0; }
    if (total) total.textContent = money(t);
  }
  form.addEventListener('input', function (e) { if (e.target === fee) fee.dataset.auto = ''; sum(); });
  var timer = null, last = '';
  function ask() {
    var q = 'city=' + encodeURIComponent(val('city')) + '&state=' + encodeURIComponent(val('state')) + '&zip=' + encodeURIComponent(val('zip')) + '&firm=' + encodeURIComponent(val('law_firm'));
    if (q === last || (!val('city') && !val('zip') && !val('state'))) return; last = q;
    fetch('/fees/suggest?' + q).then(function (r) { return r.json(); }).then(function (d) {
      if (!hint) return;
      if (!d || !d.fee) { hint.hidden = true; return; }
      var why = 'Usual fee for ' + d.basis + ': ' + money(d.fee) + ' (' + d.n + ' of ' + d.of + ' past job' + (d.of === 1 ? '' : 's') + ')';
      if (d.others && d.others.length) why += '. Also seen: ' + d.others.map(function (o) { return money(o.fee) + ' x' + o.n; }).join(', ');
      var empty = !fee.value.trim(), mine = fee.dataset.auto === '1';
      hint.textContent = ''; hint.hidden = false;
      if ((empty || mine) && !fee.dataset.saved) { fee.value = d.fee; fee.dataset.auto = '1'; fee.classList.add('addrok'); setTimeout(function () { fee.classList.remove('addrok'); }, 1600); sum(); hint.appendChild(document.createTextNode(why + '. Filled in for you, change it if this job is different.')); }
      else if (String(parseFloat(fee.value)) !== String(d.fee)) {
        hint.appendChild(document.createTextNode(why + '. '));
        var b = document.createElement('button'); b.type = 'button'; b.className = 'btn ghost small'; b.textContent = 'Use ' + money(d.fee);
        b.addEventListener('click', function () { fee.value = d.fee; fee.dataset.auto = '1'; sum(); hint.hidden = true; }); hint.appendChild(b);
      } else hint.appendChild(document.createTextNode(why + '.'));
    }).catch(function () {});
  }
  ['city', 'state', 'zip', 'law_firm'].forEach(function (n) { var x = f(n); if (x) { x.addEventListener('change', function () { clearTimeout(timer); timer = setTimeout(ask, 250); }); } });
  sum(); setTimeout(ask, 400);
})();
