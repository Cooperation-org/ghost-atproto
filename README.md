# Zombie Sidecar

Bluesky sign-in and two-way comments for [Ghost](https://ghost.org), running **beside** Ghost instead of inside it.

Ghost stays stock, so you can install its updates as soon as they come out. These features were first built in the [Zombie](https://github.com/Cooperation-org/Zombie) fork of Ghost.

## What it does

1. "Sign in with Bluesky" comes first in Ghost's own sign-in window. One click opens Bluesky, which asks only who they are (`atproto`). They can then comment at once.
2. When they start a comment, they are asked: *post as yourself?* If they agree, Bluesky asks them to allow it. From then on, their comments post as them.
3. If they don't, the blog's account posts for them: "Ann (@ann.example.com) commented: …".
4. Replies on Bluesky come back as comments, threaded.

## Pick what you want

Each feature is a separate yes or no. `comments`, `share`, `publish`, `subscribe` and `recommend` are on by default; `announce` and `actions` are off:

| Feature | What it adds |
| --- | --- |
| `comments` | Everything above |
| `share` | A "Share on Bluesky" link on each post. Once the blog's account has posted the article, sharing quotes that post, so readers are led to one discussion |
| `publish` | Publishes all your public posts, old and new, automatically in the open [standard.site](https://standard.site) format, so Bluesky and reader apps recognise them. Give a post the internal tag `#ramble` to leave it out |
| `subscribe` | "Subscribe with Bluesky". Adds your blog to the reader's own subscription list and, if they like, follows your account |
| `recommend` | When someone subscribes, offers the blogs in your Ghost Recommendations that also use standard.site. Never pre-ticked |
| `announce` | Posts each new article on Bluesky from the blog's account, about 10 minutes after you publish, unless you already shared it |
| `actions` | [Civic action cards](#civic-action-cards) in your posts |

A post's thread is any Bluesky post by the blog's account that links to it. Share the post and the two are connected within a few minutes. Replies made before then are brought in too. If someone else shares the article first, their thread is not connected. If the blog's account shares it more than once, the newest post is the canonical one.

All the rules, and the reasons for them: [src/README.md](src/README.md).

Background: [AT Proto OAuth with Progressive Scope Upgrade](https://linkedtrust.us/blog/at-proto-oauth-with-progressive-scope-upgrade-a-how-to/). It describes the first version, built into a fork of Ghost. This one does the same through Ghost's Admin API.

## Civic action cards

Give readers something to do. A card shows an event's picture, date, place and host, with a button to sign up.

- **From [Mobilize](https://www.mobilize.us):** paste the event's link on its own line in your post. Details stay current, the next date is shown for repeating events, and a finished event is marked as past.
- **Your own:** open `/bluesky/actions` on your blog, fill in the card and copy it into your post. You can also find Mobilize events near a zip code there.

Email readers get a normal link instead of the card. If Mobilize is down, cards it has already loaded keep working, and new ones stay links.

The first version, [koenig-civic-action-card](https://github.com/Cooperation-org/koenig-civic-action-card), added a card to Ghost's own editor. That meant patching and rebuilding the editor, and doing it again after each Ghost update. This one leaves Ghost alone.

## Install

For a self-hosted Ghost 6 on Linux, with systemd, nginx and Node 22.13 or newer. Ghost needs `POST /comments/` in its Admin API; this was developed and tested on 6.85.1.

```sh
git clone https://github.com/Cooperation-org/ghost-atproto && cd ghost-atproto
sudo node setup.mjs
```

It asks for your blog address, a Ghost Admin API key, your Bluesky handle and an app password. It checks each one, asks which features you want, and sets up the service and nginx. If nginx rejects the change, it is undone.

Then paste the one line it gives you into Ghost's **Settings > Code injection > Site footer**. You don't need to edit your theme. That line adds the Bluesky button to the sign-in window in the reader's browser; Ghost's files are not changed. If a future Ghost redesigns that window, the button may need an update here, and email sign-in keeps working.

- **Change your mind:** run it again. It remembers your answers.
- **Update:** `git pull && sudo node setup.mjs`
- **Remove:** `sudo node setup.mjs --remove`

Not using nginx? Send `/bluesky/` to `http://127.0.0.1:2380`, and `/.well-known/site.standard.publication` to `http://127.0.0.1:2380/bluesky/publication`. Hosted Ghost(Pro) can't run this, because it needs a small program on the same address as the blog.

Each blog runs its own copy with its own settings and its own Bluesky account.

## Security

- **Least access.** Sign-in asks for identity only, and that access is given back straight away. Posting asks for `repo:app.bsky.feed.post?action=create`: it can create posts, but not delete, follow, or read messages. Servers that refuse that permission get `transition:generic`.
- **Subscribing is used once.** It asks only for the subscription list and the follow, does it, and gives the access back.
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

## History

This project began as a Ghost to Bluesky bridge built by Golda Velez, sahdasamier, Marwan Fouz, SIA, supersonicwisd1, Hussain Hamim and Orjiene Kenechukwu. Their work on syncing comments, standard.site publishing and sign-in led to this version, and their full history is in this repository.

## Extras

[extras](extras) has a Ghost theme and a safe automatic Ghost updater. Both are optional.

## License

MIT, except [extras/gold-pot](extras/gold-pot), which is GPL-2.0-or-later.
