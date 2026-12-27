// Adds or removes the sidecar's lines in an nginx site file. Pure text in, text out.
const START = '    # >>> zombie-sidecar', END = '    # <<< zombie-sidecar';
const lines = root => `${START}
    location ${root}/bluesky/ {
        proxy_pass http://127.0.0.1:2380;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        client_max_body_size 8k;
        access_log off;
    }
    location = /.well-known/site.standard.publication${root} {
        proxy_pass http://127.0.0.1:2380${root}/bluesky/publication;
    }
${END}
`;
export const nginxRemove = t => t.replace(/ {4}# >>> zombie-sidecar\n[\s\S]*?# <<< zombie-sidecar\n/g, '');
function blocks(t) { // [start, end] of each top-level server { }
  const out = []; let depth = 0, from = -1; for (let i = 0; i < t.length; i++) { const c = t[i]; if (c === '#') { while (i < t.length && t[i] !== '\n') i++; continue; } if (c === '"' || c === "'") { const e = t.indexOf(c, i + 1); if (e > 0) i = e; continue; }
    if (c === '{') { if (depth === 0) from = /server\s*$/.test(t.slice(Math.max(0, i - 40), i)) ? i : -1; depth++; } else if (c === '}') { depth--; if (depth === 0 && from >= 0) out.push([from, i]); } } return out; }
export function nginxAdd(text, host, root) {
  let t = nginxRemove(text);
  for (const [a, b] of blocks(t).reverse()) { const s = t.slice(a, b), names = /\bserver_name\s+([^;]+);/.exec(s)?.[1].split(/\s+/) || [];
    if (!names.includes(host) || !/\bproxy_pass\s/.test(s) || s.includes(`location ${root}/bluesky/`)) continue; // only the block that already serves Ghost
    const at = s.search(/^[ \t]*location\s/m); if (at < 0) continue; let add = lines(root); if (s.includes(`/.well-known/site.standard.publication${root} {`)) add = add.replace(/ {4}location = [\s\S]*?\n {4}\}\n/, '');
    t = t.slice(0, a + at) + add + t.slice(a + at); }
  return t;
}
