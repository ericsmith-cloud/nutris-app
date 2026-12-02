// Spreadsheet-style tables: click a header to sort, type to search, pick filters.
// Works on any <table class="sheet"> inside a [data-grid] wrapper. Rows can carry data-href to open on click.
(function () {
  document.querySelectorAll('[data-grid]').forEach(function (wrap) {
    var table = wrap.querySelector('table.sheet');
    if (!table) return;
    var tbody = table.tBodies[0];
    var rows = Array.prototype.slice.call(tbody.rows);
    var search = wrap.querySelector('[data-search]');
    var filters = Array.prototype.slice.call(wrap.querySelectorAll('select[data-filter]'));
    var count = wrap.querySelector('[data-count]');
    var clear = wrap.querySelector('[data-clear]');

    function apply() {
      var q = search ? search.value.trim().toLowerCase() : '';
      var shown = 0;
      rows.forEach(function (r) {
        var ok = !q || r.textContent.toLowerCase().indexOf(q) !== -1;
        filters.forEach(function (f) {
          if (ok && f.value && (r.getAttribute('data-' + f.getAttribute('data-filter')) || '').split('|').indexOf(f.value) === -1) ok = false;
        });
        r.style.display = ok ? '' : 'none';
        if (ok) shown++;
      });
      if (count) count.textContent = shown === rows.length ? rows.length + ' rows' : shown + ' of ' + rows.length + ' rows';
    }
    if (search) search.addEventListener('input', apply);
    filters.forEach(function (f) { f.addEventListener('change', apply); });
    if (clear) clear.addEventListener('click', function () {
      if (search) search.value = '';
      filters.forEach(function (f) { f.value = ''; });
      apply();
    });

    Array.prototype.forEach.call(table.tHead.rows[0].cells, function (th, col) {
      if (th.hasAttribute('data-nosort')) return;
      th.classList.add('sortable');
      th.addEventListener('click', function () {
        var dir = th.getAttribute('data-dir') === 'asc' ? 'desc' : 'asc';
        Array.prototype.forEach.call(table.tHead.rows[0].cells, function (h) { h.removeAttribute('data-dir'); });
        th.setAttribute('data-dir', dir);
        var num = th.hasAttribute('data-num');
        rows.sort(function (a, b) {
          var x = a.cells[col].getAttribute('data-v') || a.cells[col].textContent.trim();
          var y = b.cells[col].getAttribute('data-v') || b.cells[col].textContent.trim();
          if (num) { x = parseFloat(x) || 0; y = parseFloat(y) || 0; }
          var c = num ? x - y : x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' });
          if (!x && y) c = 1; else if (x && !y) c = -1; // blanks last
          return dir === 'asc' ? c : -c;
        });
        rows.forEach(function (r) { tbody.appendChild(r); });
      });
    });

    tbody.addEventListener('click', function (e) {
      var tr = e.target.closest('tr[data-href]');
      if (tr && !e.target.closest('a, button, input, select')) window.location = tr.getAttribute('data-href');
    });
    apply();
  });
})();
