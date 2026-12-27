// Turns a Mobilize event link on its own line, or a card made at /bluesky/actions, into a civic action card.
// If anything fails, the reader still has the link.
(function () {
  var me = document.currentScript, base = new URL(me.src).pathname.replace(/\/[^/]*$/, '');
  function el(n, cls, kids) { var e = document.createElement(n); if (cls) e.className = 'zs-' + cls; [].concat(kids || []).forEach(function (k) { if (k) e.append(k); }); return e; }
  function a(href, cls, kids) { var e = el('a', cls, kids); e.href = href; e.target = '_blank'; e.rel = 'noopener'; return e; }
  function web(u) { try { u = new URL(u); return /^https?:$/.test(u.protocol) ? u.href : ''; } catch (e) { return ''; } }
  function when(c) {
    if (!c.start) return ''; var o = { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: c.zone, timeZoneName: 'short' }, d = new Date(c.start);
    if (isNaN(d)) return ''; if (d.getFullYear() !== new Date().getFullYear()) o.year = 'numeric';
    try { return d.toLocaleString('en-US', o); } catch (e) { delete o.timeZone; return d.toLocaleString('en-US', o); }
  }
  function row(name, text) { return text ? el('div', 'row', [el('dt', '', name), el('dd', '', text)]) : null; }
  function render(c) {
    var past = c.past || (c.start && !('past' in c) && new Date(c.start) < Date.now() - 216e5), url = web(c.url), org = web(c.orgUrl), pic = web(c.image), img;
    if (pic) { img = el('img', 'pic'); img.src = pic; img.alt = ''; img.loading = 'lazy'; img.onerror = function () { img.remove(); }; }
    var go = past ? (org ? a(org, 'go zs-quiet', 'More from ' + (c.org || 'this group')) : null) : url ? a(url, 'go', c.button || 'Take action') : null;
    return el('aside', 'card' + (past ? ' zs-past' : ''), [img, el('div', 'in', [
      el('div', 'kind', (past ? 'Past event' : c.type || 'Take action')),
      el('div', 'title', url ? a(url, '', c.title) : c.title), c.text ? el('p', 'text', c.text) : null,
      el('dl', 'facts', [row('When', when(c) + (c.more && !past ? ' and ' + c.more + ' more date' + (c.more > 1 ? 's' : '') : '')), row('Where', [c.place, c.online ? 'Online' : ''].filter(Boolean).join(' or ')), row('Host', c.org)]), go])]);
  }
  function style() {
    if (document.getElementById('zs-style')) return; var s = document.createElement('style'); s.id = 'zs-style';
    s.textContent = '.zs-card{display:block;margin:1.8em 0;border:1px solid rgba(128,128,128,.4);border-radius:10px;overflow:hidden;background:#fff;color:#222;font-size:16px;line-height:1.5;text-align:left}'
      + '.zs-card .zs-pic{display:block;width:100%;max-height:300px;object-fit:cover;margin:0;border-radius:0}.zs-card .zs-in{padding:18px 20px 20px}'
      + '.zs-card .zs-kind{font-size:13px;font-weight:600;color:#1f6f43}.zs-card .zs-title{font-size:1.35em;line-height:1.25;font-weight:700;margin:2px 0 8px}.zs-card .zs-title a{color:inherit;text-decoration:none}.zs-card .zs-title a:hover{text-decoration:underline}'
      + '.zs-card .zs-text{margin:0 0 12px;font-size:1em}.zs-card .zs-facts{margin:0 0 16px;padding:0}.zs-card .zs-row{display:flex;gap:10px;margin:0}.zs-card dt{flex:0 0 3.6em;margin:0;color:#666;font-weight:400}.zs-card dd{margin:0;padding:0;overflow-wrap:anywhere}'
      + '.zs-card .zs-go{display:inline-block;padding:9px 18px;border-radius:7px;background:#1f6f43;color:#fff;font-weight:600;text-decoration:none}.zs-card .zs-go:hover,.zs-card .zs-go:focus-visible{background:#164f30;color:#fff}'
      + '.zs-card .zs-quiet{background:none;color:#1f6f43;box-shadow:inset 0 0 0 1px #1f6f43}.zs-past .zs-pic{filter:grayscale(1);opacity:.7}.zs-past .zs-kind{color:#666}';
    document.head.append(s);
  }
  function show(spot, c) { style(); var card = render(c); spot.replaceWith(card); return card; }
  function run() {
    document.querySelectorAll('[data-action-card]').forEach(function (n) { try { var c = JSON.parse(n.dataset.actionCard); if (c && c.title) show(n, c); } catch (e) {} });
    var seen = [];
    document.querySelectorAll('a[href*="mobilize.us/"]').forEach(function (l) {
      var m = /^https?:\/\/(?:www\.)?mobilize\.us\/(?:[^?#]*\/)?event\/(\d{1,12})(?:[/?#]|$)/.exec(l.href), p = l.closest('.kg-bookmark-card,.kg-embed-card') || l.closest('p');
      // Only a link that stands alone. A link inside a sentence stays a link.
      if (!m || !p || l.closest('.zs-card,nav,header,footer') || seen.indexOf(p) >= 0 || (p.tagName === 'P' && p.textContent.trim() !== l.textContent.trim())) return;
      seen.push(p);
      fetch(base + '/action?id=' + m[1]).then(function (r) { return r.ok ? r.json() : null; }).then(function (c) { if (c && c.title) show(p, c); }).catch(function () {});
    });
  }
  window.zombieActionCard = function (spot, c) { style(); spot.replaceChildren(render(c)); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();
})();
