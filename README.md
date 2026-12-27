# Zombie Sidecar

Bluesky sign-in and two-way comments for [Ghost](https://ghost.org), running **beside** Ghost instead of inside it.

This replaces the [Zombie](https://github.com/Cooperation-org/Zombie) fork. Ghost stays stock, so you can install its updates as soon as they come out.

## What it does

1. A reader signs in with Bluesky. It asks only who they are (`atproto`), and they can comment at once.
2. When they start a comment, they are asked: *post as yourself?* If they agree, Bluesky asks them to allow it. From then on, their comments post as them.
3. If they don't, the blog's account posts for them: "Ann (@ann.example.com) commented: …".
4. Replies on Bluesky come back as comments, threaded.

A post's thread is any Bluesky post by the blog's account that links to it. Share the post and the two are connected within a few minutes.

Background: [AT Proto OAuth with Progressive Scope Upgrade](https://linkedtrust.us/blog/at-proto-oauth-with-progressive-scope-upgrade-a-how-to/). That article says this needs a fork. Ghost's Admin API can now add comments and create sign-in links, so it no longer does.

## Install

Needs Node 22.13+, nginx (or similar), and a Ghost 6 version whose Admin API has `POST /comments/`. Developed and tested on 6.85.1.

```sh
sudo useradd --system --no-create-home --shell /usr/sbin/nologin zombie-sidecar
sudo cp -r . /opt/zombie-sidecar && cd /opt/zombie-sidecar && sudo npm ci --omit=dev --ignore-scripts
sudo install -m600 .env.example /etc/zombie-sidecar.env    # then fill it in
sudo cp deploy/zombie-sidecar.service /etc/systemd/system/
sudo systemctl enable --now zombie-sidecar
```

Add `deploy/nginx.conf` to the blog's `server` block and reload nginx. In the theme, put this next to `{{comments}}`:

```html
<script defer src="/bluesky/comments.js"></script>
```

Each blog runs its own copy with its own settings and its own Bluesky account.

## Security

- **Least access.** Sign-in asks for identity only, and that access is given back straight away. Posting asks for `repo:app.bsky.feed.post?action=create`: it can create posts, but not delete, follow, or read messages. Servers that refuse that permission get `transition:generic`.
- **Tied to one browser.** A sign-in must finish in the browser that started it.
- **Only you can change your access.** Granting or stopping "post as me" needs your own signed-in session.
- **People are matched by DID,** never by handle or email.
- **Tokens are encrypted** (AES-256-GCM) in a separate database that Ghost's user can't read. The key is in a root-only file.
- **Confidential OAuth client** with DPoP and PKCE.
- **Retries don't post twice.** Record keys are chosen and saved before sending. If someone's permission is withdrawn, they are asked again before the blog's account speaks for them.
- **Limits** on sign-in attempts and on how much one reader can post through the blog's account.
- Bluesky text is escaped. Flagged posts, hidden replies, and people who ask not to be shown to logged-out visitors are not copied. Deleted replies are hidden here.
- Runs as its own user in a restricted systemd service, listening on localhost only.

Two things to know. The Ghost Admin API key can do a lot in Ghost, so protect `/etc/zombie-sidecar.env`. And a Bluesky app password can post anything as the blog's account, so use one made only for this.

## Tests

`npm test`

## License

MIT
