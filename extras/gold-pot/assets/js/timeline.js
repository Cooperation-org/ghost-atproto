// Turns the flat, newest-first post list into year > month > day.
(function () {
  var list = document.getElementById('timeline');
  if (!list) return;
  var months = 'January February March April May June July August September October November December'.split(' ');
  var items = Array.prototype.slice.call(list.children), root = document.createElement('div'), years = {}, year, month;
  root.id = 'timeline';
  function group(parent, label) {
    var d = document.createElement('details'), s = document.createElement('summary'), n = document.createElement('span');
    s.textContent = label + ' '; s.appendChild(n); d.appendChild(s); d.open = true; parent.appendChild(d);
    return { el: d, n: n, count: 0, kids: {} };
  }
  items.forEach(function (li) {
    var p = li.getAttribute('data-d').split('-'), y = p[0], m = p[1];
    year = years[y] || (years[y] = group(root, y));
    year.el.dataset.k = y;
    month = year.kids[m] || (year.kids[m] = group(year.el, months[m - 1]));
    month.el.dataset.k = y + '-' + m;
    if (!month.ul) { month.ul = document.createElement('ul'); month.el.appendChild(month.ul); }
    year.n.textContent = ++year.count; month.n.textContent = ++month.count;
    var day = document.createElement('b'); day.textContent = +p[2];
    li.insertBefore(day, li.firstChild); month.ul.appendChild(li);
    var a = li.querySelector('a');
    if (a.pathname === location.pathname) a.setAttribute('aria-current', 'page');
  });
  // One top triangle: open shows every title, closed folds back to the years.
  var title = document.getElementById('timeline-title'), top = document.createElement('button');
  top.type = 'button'; top.textContent = title.textContent; title.textContent = ''; title.appendChild(top);
  function turn(el, open) { el.querySelectorAll('details').forEach(function (k) { k.open = open; }); }
  function sync() { top.setAttribute('aria-expanded', !!root.querySelector('details[open]')); }
  top.addEventListener('click', function () { turn(root, top.getAttribute('aria-expanded') !== 'true'); sync(); });
  // Turning any other triangle turns everything under it the same way.
  root.addEventListener('click', function (e) {
    var s = e.target.closest('summary');
    if (s) turn(s.parentNode, !s.parentNode.open);
  });
  root.addEventListener('toggle', sync, true);
  list.replaceWith(root);
  // Keep the reader's place in the column, and what they folded, from page to page.
  var menu = document.getElementById('menu'), saved = null;
  try { saved = JSON.parse(sessionStorage.getItem('timeline')); } catch (e) {}
  if (saved) {
    root.querySelectorAll('details').forEach(function (k) { k.open = saved.shut.indexOf(k.dataset.k) < 0; });
    menu.scrollTop = saved.top;
  }
  window.addEventListener('pagehide', function () {
    var shut = [];
    root.querySelectorAll('details:not([open])').forEach(function (k) { shut.push(k.dataset.k); });
    try { sessionStorage.setItem('timeline', JSON.stringify({ top: menu.scrollTop, shut: shut })); } catch (e) {}
  });
  sync();
})();
