// Smart address box: suggestions under the street address, and one click fills city, state and ZIP.
(function () {
  function token() { return 'xxxxxxxxxxxx4xxxyxxxxxxxxxxxxxxx'.replace(/[xy]/g, function (c) { var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }); }
  function setup(input) {
    var form = input.form; if (!form || input.dataset.addr) return; input.dataset.addr = '1';
    input.setAttribute('autocomplete', 'off');
    var box = document.createElement('div'); box.className = 'addrbox'; box.hidden = true;
    var wrap = input.parentNode; wrap.classList.add('addrwrap'); wrap.appendChild(box);
    var timer = null, items = [], at = -1, session = token(), seq = 0, quiet = false;
    function field(n) { return form.querySelector('[name="' + n + '"]'); }
    function close() { box.hidden = true; at = -1; items = []; clearTimeout(timer); seq++; }
    function fill(a) {
      input.value = a.address || input.value;
      var c = field('city'), s = field('state'), z = field('zip');
      if (c && a.city) c.value = a.city;
      if (s && a.state) { s.value = a.state; if (s.value !== a.state) { [].forEach.call(s.options || [], function (o) { if (o.value.toUpperCase() === a.state.toUpperCase() || o.text.toUpperCase() === a.state.toUpperCase()) s.value = o.value; }); } }
      if (z && a.zip) z.value = a.zip;
      quiet = true;
      [input, c, s, z].forEach(function (el) { if (el) { el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); el.classList.add('addrok'); setTimeout(function () { el.classList.remove('addrok'); }, 1600); } });
      quiet = false; close(); session = token();
    }
    function pick(i) {
      var a = items[i]; if (!a) return;
      if (a.src === 'past') return fill(a);
      box.classList.add('busy');
      fetch('/addr/place?id=' + encodeURIComponent(a.id) + '&s=' + session).then(function (r) { return r.json(); }).then(function (d) {
        box.classList.remove('busy'); if (d && d.address) fill(d); else close();
      }).catch(function () { box.classList.remove('busy'); close(); });
    }
    function draw() {
      box.textContent = '';
      items.forEach(function (a, i) {
        var b = document.createElement('button'); b.type = 'button'; b.className = 'addropt' + (i === at ? ' on' : '');
        var m = document.createElement('strong'); m.textContent = a.main; b.appendChild(m);
        var s = document.createElement('span'); s.textContent = a.sub || ''; b.appendChild(s);
        if (a.src === 'past') { var t = document.createElement('em'); t.textContent = a.uses > 1 ? 'Used ' + a.uses + ' times' : 'Used before'; b.appendChild(t); }
        b.addEventListener('mousedown', function (e) { e.preventDefault(); pick(i); });
        box.appendChild(b);
      });
      box.hidden = !items.length;
    }
    input.addEventListener('input', function () {
      if (quiet) return; // the box was just filled from a pick: do not search again
      clearTimeout(timer); var q = input.value.trim();
      if (q.length < 3) { items = []; return close(); }
      timer = setTimeout(function () {
        var mine = ++seq;
        fetch('/addr/suggest?q=' + encodeURIComponent(q) + '&s=' + session).then(function (r) { return r.json(); }).then(function (d) {
          if (mine !== seq) return; items = (d && d.items) || []; at = -1; draw();
        }).catch(function () {});
      }, 220);
    });
    input.addEventListener('keydown', function (e) {
      if (box.hidden) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); at = Math.min(items.length - 1, at + 1); draw(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); at = Math.max(0, at - 1); draw(); }
      else if (e.key === 'Enter' && at >= 0) { e.preventDefault(); pick(at); }
      else if (e.key === 'Escape') close();
    });
    input.addEventListener('blur', function () { setTimeout(close, 150); });
  }
  function all() { [].forEach.call(document.querySelectorAll('form input[name="address"]'), setup); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', all); else all();
})();
// Phones and tablets: slide the top menu so the page you are on is in view.
(function () {
  function show() {
    var on = document.querySelector('.top nav a.on'); var nav = on && on.parentNode;
    if (!nav || nav.scrollWidth <= nav.clientWidth) return;
    var a = on.getBoundingClientRect(), n = nav.getBoundingClientRect();
    nav.scrollLeft += (a.left - n.left) - (n.width - a.width) / 2;
  }
  window.addEventListener('load', show);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', show); else show();
})();

// One press is enough: after a form is sent, its buttons switch off so a second click cannot send it twice.
(function () {
  document.addEventListener('submit', function (e) {
    var f = e.target; if (!f || e.defaultPrevented || (f.getAttribute('method') || '').toLowerCase() !== 'post') return;
    if (f.dataset.sent) { e.preventDefault(); return; }
    f.dataset.sent = '1';
    setTimeout(function () {
      [].forEach.call(f.querySelectorAll('button'), function (b) { if ((b.getAttribute('type') || 'submit') === 'submit') { b.disabled = true; b.classList.add('sending'); } });
    }, 0);
    setTimeout(function () { release(f); }, 12000);
  });
  function release(f) { delete f.dataset.sent; [].forEach.call(f.querySelectorAll('button.sending'), function (b) { b.disabled = false; b.classList.remove('sending'); }); }
  window.addEventListener('pageshow', function () { [].forEach.call(document.querySelectorAll('form'), release); });
})();
