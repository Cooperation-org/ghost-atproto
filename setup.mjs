#!/usr/bin/env node
// sudo node setup.mjs           install, or change settings (your answers are remembered)
// sudo node setup.mjs --remove  take it out again
import { createInterface } from 'node:readline/promises'; import { execFileSync as x } from 'node:child_process'; import { randomBytes } from 'node:crypto'; import fs from 'node:fs'; import { Writable } from 'node:stream';
import { nginxAdd, nginxRemove } from './deploy/nginx-edit.mjs';
const ENV = '/etc/zombie-sidecar.env', APP = '/opt/zombie-sidecar', DATA = '/var/lib/zombie-sidecar', UNIT = '/etc/systemd/system/zombie-sidecar.service', SRC = import.meta.dirname;
const die = m => { console.error('\n' + m); process.exit(1); };
if (process.getuid() !== 0) die('Please run this with sudo.');
const [maj, min] = process.versions.node.split('.').map(Number); if (maj < 22 || (maj === 22 && min < 13)) die(`Node 22.13 or newer is needed. This is ${process.versions.node}.`);
let hidden = false; // while a key or password is typed, nothing is shown
const screen = new Writable({ write(c, e, done) { if (!hidden) process.stdout.write(c, e); done(); } });
const rl = createInterface({ input: process.stdin, output: screen, terminal: !!process.stdin.isTTY });
const ask = async (q, d = '') => (await rl.question(`${q}${d ? ` [${d}]` : ''}: `)).trim() || d;
const secret = async (q, had) => { process.stdout.write(`${q}${had ? ' [keep the saved one]' : ''}: `); hidden = true; const v = (await rl.question('')).trim(); hidden = false; console.log(); return v || had || ''; };
const yes = async (q, d) => /^y/i.test(await ask(`${q} (y/n)`, d ? 'y' : 'n'));
const sites = () => { const d = '/etc/nginx/sites-enabled'; return fs.existsSync(d) ? [...new Set(fs.readdirSync(d).map(f => fs.realpathSync(`${d}/${f}`)))].filter(f => fs.statSync(f).isFile()) : []; };
function editNginx(change) { // every changed file is put back if nginx rejects the result
  const undo = []; for (const f of sites()) { const a = fs.readFileSync(f, 'utf8'), b = change(a); if (b !== a) { undo.push([f, a]); fs.writeFileSync(f, b); } }
  if (!undo.length) return 0; try { x('nginx', ['-t'], { stdio: 'pipe' }); x('systemctl', ['reload', 'nginx']); } catch (e) { for (const [f, a] of undo) fs.writeFileSync(f, a); die('nginx did not accept the change, so it was undone.\n' + (e.stderr || '')); } return undo.length; }
const old = fs.existsSync(ENV) ? Object.fromEntries(fs.readFileSync(ENV, 'utf8').split('\n').filter(l => /^\w+=/.test(l)).map(l => l.split(/=(.*)/s).slice(0, 2))) : {};

if (process.argv.includes('--remove')) {
  if (!await yes('Remove Zombie Sidecar? Comments stay in Ghost', false)) process.exit(0);
  try { x('systemctl', ['disable', '--now', 'zombie-sidecar'], { stdio: 'pipe' }); } catch {}
  editNginx(nginxRemove); fs.rmSync(UNIT, { force: true }); x('systemctl', ['daemon-reload']);
  console.log(`Removed. Settings (${ENV}) and data (${DATA}) are kept in case you come back; delete them yourself if you won't.\nAlso delete the line from Ghost's Code injection, and the integration in Ghost.`); process.exit(0);
}
console.log('Zombie Sidecar setup. Nothing is changed until the end.\n');
const site = (await ask('Blog address', old.SITE_URL || 'https://')).replace(/\/+$/, ''); let u; try { u = new URL(site); } catch { die('That is not a web address.'); } if (u.protocol !== 'https:') die('The blog must use https.');
console.log(`\nIn ${site}/ghost/#/settings/integrations choose "Add custom integration", name it Zombie Sidecar, and copy its Admin API key.`);
const key = await secret('Admin API key', old.GHOST_ADMIN_KEY);
const { ghostApi } = await import('./src/ghost.js'); if (!/^[0-9a-f]{24}:[0-9a-f]{64}$/.test(key)) die('That does not look like an Admin API key.');
let title; try { const g = ghostApi({ site, adminKey: key }); title = (await g.site()).title; await g.recentComments(1); console.log(`Connected to "${title}".`); } catch (e) { die(`Ghost did not accept that: ${e.message}\nA recent Ghost 6 is needed.`); }
const handle = (await ask("\nBluesky handle for the blog's account", old.BLOG_HANDLE)).replace(/^@/, '');
console.log('Make an app password just for this: https://bsky.app/settings/app-passwords');
const pass = await secret('App password', old.BLOG_APP_PASSWORD);
const { bsky } = await import('./src/bsky.js'); try { const b = bsky({ blogHandle: handle, blogPassword: pass }); await b.asBlog('com.atproto.repo.deleteRecord', { repo: (await b.blog()).did, collection: 'app.bsky.feed.post', rkey: '3aaaaaaaaaaaa' }); console.log('Bluesky account works.'); } catch (e) { die(`Bluesky did not accept that: ${e.message}`); }
const had = old.FEATURES?.split(','), on = (f, d) => had ? had.includes(f) : d;
console.log('\nChoose what you want. You can run this again to change it.');
const F = []; for (const [f, d, q] of [
  ['comments', true, 'Bluesky sign-in and two-way comments'], ['share', true, '"Share on Bluesky" link on posts'],
  ['publish', true, 'Publish posts in the open standard.site format, so Bluesky and reader apps recognise them'],
  ['subscribe', true, '"Subscribe with Bluesky" (uses the standard.site format)'], ['recommend', true, 'Offer the blogs in your Ghost Recommendations when people subscribe'],
  ['announce', false, `Automatically post each new article on Bluesky as @${handle}`],
  ['actions', false, 'Civic action cards: Mobilize event links become cards with a sign-up button']]) if (await yes('  ' + q, on(f, d))) F.push(f);
const tag = F.includes('publish') && await yes('  Let Bluesky recognise your links when others share them (adds a line to each post\'s Code injection)', old.TAG_POSTS === 'yes' || !had);
const hops = await ask('\nHow many proxies are in front of Ghost? 1 = nginx only, 2 = nginx behind Cloudflare or another proxy', old.PROXY_HOPS || '1');
const settings = { SITE_URL: site, GHOST_ADMIN_KEY: key, BLOG_HANDLE: handle, BLOG_APP_PASSWORD: pass, SIDECAR_SECRET: old.SIDECAR_SECRET || randomBytes(32).toString('hex'), CLIENT_NAME: old.CLIENT_NAME || title.replace(/[\r\n"'\\$`]/g, ''), PROXY_HOPS: hops, FEATURES: F.join(','), ...(old.PUBLICATION_URI && { PUBLICATION_URI: old.PUBLICATION_URI }), TAG_POSTS: tag ? 'yes' : 'no' };
for (const v of Object.values(settings)) if (/[\r\n]/.test(v)) die('An answer contained a line break.');
const { loadConfig } = await import('./src/config.js'); try { loadConfig(settings); } catch (e) { die(e.message); }
if (!await yes('\nInstall now?', true)) process.exit(0);

try { x('id', ['zombie-sidecar'], { stdio: 'pipe' }); } catch { x('useradd', ['--system', '--no-create-home', '--shell', '/usr/sbin/nologin', 'zombie-sidecar']); }
if (SRC !== APP) { fs.mkdirSync(APP, { recursive: true }); for (const f of ['src', 'public', 'deploy', 'setup.mjs', 'package.json', 'package-lock.json']) fs.cpSync(`${SRC}/${f}`, `${APP}/${f}`, { recursive: true, force: true }); }
x('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-fund'], { cwd: APP, stdio: 'inherit' }); x('chown', ['-R', 'root:root', APP]); x('chmod', ['-R', 'u=rwX,go=rX', APP]);
fs.writeFileSync(ENV + '.new', Object.entries(settings).map(([k, v]) => `${k}=${v}\n`).join(''), { mode: 0o600 }); fs.renameSync(ENV + '.new', ENV);
fs.copyFileSync(`${APP}/deploy/zombie-sidecar.service`, UNIT); x('systemctl', ['daemon-reload']); x('systemctl', ['enable', 'zombie-sidecar'], { stdio: 'pipe' }); x('systemctl', ['restart', 'zombie-sidecar']);
const n = editNginx(t => nginxAdd(t, u.hostname, u.pathname.replace(/\/$/, '')));
await new Promise(r => setTimeout(r, 4000)); let up = false; try { up = (await fetch(`${site}/bluesky/health`, { signal: AbortSignal.timeout(10000) })).ok; } catch {}
if (up) console.log('\nRunning, and reachable from the web.'); else console.log(n ? '\nInstalled, but the blog address does not reach it yet. See: journalctl -u zombie-sidecar' : `\nInstalled. Your web server was not changed automatically: send ${site}/bluesky/ to http://127.0.0.1:2380 yourself (see the README).`);
console.log(`\nLast step: in ${site}/ghost/#/settings/code-injection put this line in "Site footer":\n\n  <script defer src="${u.pathname.replace(/\/$/, '')}/bluesky/comments.js"></script>\n${F.includes('actions') ? `\nMake civic action cards at ${site}/bluesky/actions\n` : ''}`); process.exit(0);
