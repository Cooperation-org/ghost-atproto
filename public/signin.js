// Puts "Sign in with Bluesky" first in Ghost's own sign-in and sign-up window. Ghost's files are not changed:
// the window lives in a frame on the blog's own address, so this page may add to it. If Ghost changes it, email sign-in still works.
(function () {
  var base = new URL(document.currentScript.src).pathname.replace(/\/[^/]*$/, ''), fromComments = false;
  var FLY = 'M12 10.8C10.9 8.7 8 4.7 5.3 2.8 2.7.9 1.7 1.3 1 1.6.3 2 0 3.1 0 3.8c0 .7.4 5.6.6 6.4.8 2.7 3.6 3.6 6.2 3.3-3.8.6-7.2 2-2.8 6.9 4.9 5 6.7-1.1 7.6-4.2.1-.4.3-.8.4-1.1.1.3.2.7.4 1.1.9 3.1 2.7 9.2 7.6 4.2 4.4-4.9 1-6.3-2.8-6.9 2.6.3 5.4-.6 6.2-3.3.2-.8.6-5.7.6-6.4 0-.7-.3-1.8-1-2.2-.7-.3-1.7-.7-4.3 1.2C15.9 4.7 13.1 8.7 12 10.8z';
  function go(handle) {
    var f = document.createElement('form'); f.method = 'post'; f.action = base + '/login';
    [['handle', handle], ['return', location.pathname], ['comments', fromComments ? '1' : '']].forEach(function (x) { var i = document.createElement('input'); i.type = 'hidden'; i.name = x[0]; i.value = x[1]; f.append(i); });
    document.body.append(f); f.submit();
  }
  function build(d) {
    function el(n, css, text) { var e = d.createElement(n); e.style.cssText = css; if (text) e.textContent = text; return e; }
    var box = el('div', 'margin:0 0 20px;font-size:15px'), b = el('button', 'display:flex;align-items:center;justify-content:center;gap:10px;width:100%;height:44px;border:0;border-radius:6px;background:#0a66d6;color:#fff;font:inherit;font-weight:600;cursor:pointer');
    box.className = 'zs-signin'; b.type = 'button'; b.innerHTML = '<svg width="20" height="18" viewBox="0 0 24 22" fill="currentColor" aria-hidden="true"><path d="' + FLY + '"/></svg>'; b.append('Sign in with Bluesky');
    b.onclick = function () { b.disabled = true; b.style.opacity = '.6'; go(''); };
    var other = el('button', 'display:block;margin:8px auto 0;padding:4px;border:0;background:none;color:#555;font:inherit;font-size:13px;text-decoration:underline;cursor:pointer', 'My account is on another server'); other.type = 'button';
    var f = el('form', 'display:none;gap:8px;margin:10px 0 0'), i = el('input', 'flex:1;min-width:0;height:40px;padding:0 12px;border:1px solid #999;border-radius:6px;background:#fff;color:#222;font:inherit'), s = el('button', 'padding:0 16px;border:0;border-radius:6px;background:#0a66d6;color:#fff;font:inherit;font-weight:600;cursor:pointer', 'Go');
    i.placeholder = 'yourname.example.com'; i.setAttribute('aria-label', 'Your handle'); i.autocapitalize = 'none'; i.spellcheck = false; i.required = true; f.append(i, s);
    i.onkeydown = function (e) { e.stopPropagation(); }; // Enter here must not send Ghost's email form
    other.onclick = function () { other.style.display = 'none'; f.style.display = 'flex'; i.focus(); };
    f.onsubmit = function (e) { e.preventDefault(); e.stopPropagation(); if (i.value.trim()) go(i.value.trim()); };
    var or = el('div', 'display:flex;align-items:center;gap:12px;margin:18px 0 0;color:#666;font-size:13px'), line = 'flex:1;height:1px;background:#ddd'; or.append(el('span', line), 'or use email', el('span', line));
    box.append(b, other, f, or); return box;
  }
  function add(d) {
    if (!d || !d.body || d.querySelector('.zs-signin')) return;
    var spot = d.querySelector('.gh-portal-content.signin > section, .gh-portal-content.signup .gh-portal-signup'); // not on "check your email" or account pages
    if (spot && spot.querySelector('input[name=email]')) spot.prepend(build(d));
  }
  function watch(frame) {
    var d; try { d = frame.contentDocument; } catch (e) { return; }
    if (!d || !d.body || d.zsWatched) return; d.zsWatched = true; add(d);
    new MutationObserver(function () { add(d); }).observe(d.body, { childList: true, subtree: true });
  }
  function scan() { document.querySelectorAll('#ghost-portal-root iframe').forEach(function (f) { watch(f); if (!f.zsLoad) { f.zsLoad = true; f.addEventListener('load', function () { watch(f); }); } }); }
  function start() { scan(); new MutationObserver(scan).observe(document.body, { childList: true, subtree: true }); }
  // Someone who came from the comment box goes back to it.
  window.addEventListener('blur', function () { setTimeout(function () { var a = document.activeElement, r = document.getElementById('ghost-comments-root'); if (a && a.tagName === 'IFRAME') { if (r && r.contains(a)) fromComments = true; } }, 0); });
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
