# How it decides

The rules the code follows, and why.

## Which Bluesky thread belongs to an article

`discover` in [sync.js](sync.js)

- **The author is one Bluesky account:** the one in `BLOG_HANDLE`. Ghost's author names are not used. On a blog with several writers, posts from their personal accounts don't count.
- **Any post from that account that links to the article is its thread,** whether it was made with the Share button, in Bluesky itself or by `announce`. It is found within about 2 minutes. Replies that contain the link don't count.
- **The newest one is canonical.** New comments go there and the Share button quotes it. Replies to the older ones are still brought in.
- **Other people's shares are never canonical,** even if they come first. Otherwise whoever posted first would own the discussion. Once the author's post exists, sharing from the blog quotes it, which leads people back to one place.

## Comments going to Bluesky

`collect` and `push` in [sync.js](sync.js)

- **People post as themselves only if they chose to.** Signing in asks only for identity; permission to post is asked for separately, when it is needed.
- **Everyone else's comment is posted by the blog's account,** with their name in front, after 3 minutes. The wait leaves time to choose "post as me".
- **If someone withdraws permission,** the wait starts again, so the blog doesn't immediately speak for them.
- **A reply stays in the thread of the comment it answers,** even if a newer thread is canonical.
- **A comment made before the article has a thread stays on the blog.** It is not sent later.

## Replies coming from Bluesky

`pullThread` and `tidy` in [sync.js](sync.js)

- **Replies made before the thread was found are brought in too.**
- **Some are left out:** replies the author hid, flagged posts, and people who asked not to be shown to logged-out visitors.
- **Deleted on Bluesky means hidden on the blog.** It is checked twice, so a partial answer hides nothing.
- **Removed on the blog means deleted from Bluesky,** for 7 days, and only if the blog's account posted it. Posts people made as themselves are theirs.

## Publishing

[publish.js](publish.js)

- **Every public post goes to standard.site by default.** The internal tag `#ramble` keeps one out, and out of `announce`.
- **Existing records are adopted,** not duplicated.
- **If more than 5 posts vanish at once, nothing is changed.** That is more likely a fault than a decision.
- **`announce` is off by default,** because it posts in the author's name. When on, it waits 10 minutes and skips articles the author already shared.
