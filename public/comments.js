// Adds Bluesky sign-in, the "post as me" question and a link to the discussion above Ghost's comments.
(async function () {
  var base = new URL(document.currentScript.src).pathname.replace(/\/comments\.js$/, ''), root0 = base.replace(/\/bluesky$/, '');
  var tag = document.querySelector('script[data-ghost-comments]'), root = document.getElementById('ghost-comments-root');
  var spot = root || tag || document.getElementById('zombie-sidecar');
  if (!spot) return;
  var post = (tag && tag.dataset.postId) || '', box = document.createElement('div'), state = {}, member = null, asked = false, no = false;
  box.id = 'bluesky-comments'; box.style.cssText = 'font-size:15px;line-height:1.5;margin:0 0 20px';
  spot.before(box);
  function el(n, props, kids) { var e = Object.assign(document.createElement(n), props || {}); (kids || []).forEach(function (k) { e.append(k); }); return e; }
  function form(action, target, kids) { var f = el('form', { method: 'post', action: base + '/' + action }, kids); if (target) f.target = target; f.style.cssText = 'display:inline-flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0'; return f; }
  function btn(t, props) { var b = el('button', Object.assign({ textContent: t }, props || {})); b.style.cssText = 'font:inherit;padding:5px 12px;cursor:pointer;border:1px solid #1769c2;border-radius:6px;background:' + (props && props.plain ? '#fff;color:#1769c2' : '#1769c2;color:#fff'); return b; }
  function ajax(p) { return fetch(base + '/' + p, { method: 'POST', credentials: 'same-origin' }).then(load); }
  async function load() {
    try {
      var r = await Promise.all([fetch(base + '/me?post=' + post, { credentials: 'same-origin' }), fetch(root0 + '/members/api/member/', { credentials: 'same-origin' })]);
      state = await r[0].json(); member = r[1].status === 200 ? await r[1].json() : null; draw();
    } catch (e) {}
  }
  function draw() {
    var mine = member && state.email && state.email === member.email, p = el('div'); p.style.cssText = 'margin:0 0 8px';
    box.textContent = '';
    if (!state.comments || !tag) {
      // comments are off: only the links below
    } else if (!member) {
      var i = el('input', { name: 'handle', placeholder: 'yourname.bsky.social', required: true, autocomplete: 'username', autocapitalize: 'none', spellcheck: false });
      i.setAttribute('aria-label', 'Your Bluesky handle'); i.style.cssText = 'font:inherit;padding:5px 9px;border:1px solid #999;border-radius:6px;max-width:100%';
      p.append(form('login', '', [i, el('input', { type: 'hidden', name: 'return', value: location.pathname }), btn('Sign in with Bluesky to comment')]));
    } else if (mine && state.canPost) {
      var stop = btn('Stop', { type: 'button', plain: true }); stop.onclick = function () { ajax('stop'); };
      p.append('Your comments post to Bluesky as ', el('b', { textContent: '@' + state.handle }), '. ', stop);
    } else if (mine && state.thread && asked && !no) {
      var f = form('post-as-me', 'bluesky-permission', [btn('Post as @' + state.handle)]), later = btn('No thanks', { type: 'button', plain: true });
      f.onsubmit = function () { window.open('', 'bluesky-permission', 'width=520,height=720'); };
      later.onclick = function () { no = true; draw(); };
      p.style.cssText += ';padding:12px;border:1px solid #1769c2;border-radius:8px';
      var line = el('div', { textContent: 'Your comments post to Bluesky from this blog\u2019s account, @' + state.blog + '. Post as yourself instead? Bluesky will ask you to allow it.' }); line.style.marginBottom = '8px';
      p.append(line, f, ' ', later);
    } else if (mine) {
      p.append('Signed in with Bluesky as ', el('b', { textContent: '@' + state.handle }), '.');
    } else if (state.thread) p.append('Comments here also appear on Bluesky, posted by @' + state.blog + ' with your name.');
    box.append(p);
    var links = [], link = document.querySelector('link[rel=canonical]'), here = link ? link.href : location.origin + location.pathname;
    if (state.subscribe) links.push(el('a', { href: base + '/subscribe?return=' + encodeURIComponent(location.pathname), textContent: 'Subscribe' }));
    if (state.share) links.push(el('a', { href: 'https://bsky.app/intent/compose?text=' + encodeURIComponent((document.querySelector('meta[property="og:title"]') || { content: document.title }).content + '\n\n' + here), target: '_blank', rel: 'noopener', textContent: 'Share on Bluesky' }));
    if (state.thread) links.push(el('a', { href: state.thread, target: '_blank', rel: 'noopener', textContent: 'Join the discussion on Bluesky' }));
    links.forEach(function (a, i) { if (i) box.append(' \u00b7 '); box.append(a); });
  }
  // Ask at the moment they start to comment: focus moves into Ghost's comment frame.
  window.addEventListener('blur', function () { setTimeout(function () { var a = document.activeElement, r = document.getElementById('ghost-comments-root'); if (!asked && a && a.tagName === 'IFRAME' && r && r.contains(a)) { asked = true; draw(); } }, 0); });
  window.addEventListener('focus', function () { if (asked && !state.canPost) load(); });
  load();
})();
