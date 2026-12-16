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
  var by = f('requested_by'), em = f('requested_email');
  if (by) by.addEventListener('change', function () { var p = match('name', by.value); if (p) { put('requested_email', p.email); put('requested_phone', p.phone); put('law_firm', p.firm); } });
  if (em) em.addEventListener('change', function () { var p = match('email', em.value); if (p) { put('requested_by', p.name); put('requested_phone', p.phone); put('law_firm', p.firm); } });
})();
