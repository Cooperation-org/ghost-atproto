// The card page: copy a Mobilize link, or fill in your own card and copy its HTML.
(function () {
  var f = document.getElementById('own'), out = document.getElementById('html'), look = document.getElementById('look'), stamp;
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function copy(b, text) { navigator.clipboard.writeText(text).then(function () { var t = b.textContent; b.textContent = 'Copied'; clearTimeout(stamp); stamp = setTimeout(function () { b.textContent = t; }, 1500); }); }
  document.querySelectorAll('button[data-copy]').forEach(function (b) { b.onclick = function () { copy(b, b.dataset.copy); }; });
  function card() {
    var c = {}; new FormData(f).forEach(function (v, k) { v = v.trim(); if (v) c[k] = v; });
    if (c.start) { var d = new Date(c.start); if (isNaN(d)) delete c.start; else { c.start = d.toISOString(); c.zone = Intl.DateTimeFormat().resolvedOptions().timeZone; } }
    return c;
  }
  function draw() {
    var c = card(), ok = c.title && /^https?:\/\//.test(c.url || ''); document.getElementById('done').hidden = !ok; if (!ok) return;
    window.zombieActionCard(look, c);
    // The plain text inside is what email readers see.
    var d = c.start && new Date(c.start).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
    out.value = '<div data-action-card="' + esc(JSON.stringify(c)) + '"><p><strong>' + esc(c.title) + '</strong>' + [c.text, d, c.place].filter(Boolean).map(function (x) { return '<br>' + esc(x); }).join('') + '<br><a href="' + esc(c.url) + '">' + esc(c.button || 'Take action') + '</a></p></div>';
  }
  f.oninput = draw; f.onsubmit = function (e) { e.preventDefault(); }; document.getElementById('copy').onclick = function () { copy(this, out.value); }; draw();
})();
