# Instagram (No API / browser session)

Use this channel when you self-host Postiz and cannot create a Meta for Developers app. It publishes with a logged-in Instagram browser session. It does not use the Meta Graph API, a Facebook Page, or a Meta app.

The official **Instagram (Facebook Business)** and **Instagram (Standalone)** channels are unchanged.

The session cookie is a password for the Instagram account. Connect it only on a Postiz server you control. Instagram can expire the session, or ask for a checkpoint or a login code, after which you paste a fresh session and reconnect the channel.

## What it can publish

Posts are created from the normal Postiz calendar and composer.

- One image (JPG, PNG, or WEBP) becomes a feed post.
- Several files, up to 10, become a carousel. Images and videos can be mixed.
- A video (MP4 or MOV) becomes a Reel.
- The caption can be up to 2200 characters.
- Stories, collaborators, and trial reels are not available on this channel.

## Connect the channel

1. In a normal browser, log in to [instagram.com](https://www.instagram.com/) and finish any checkpoint or 2FA prompt.
2. Open DevTools → Application → Cookies → `https://www.instagram.com`.
3. Copy `sessionid`, `csrftoken`, and `ds_user_id`.
4. In Postiz, open Add Channel and choose **Instagram (No API)**.
5. Paste this JSON and connect:

```json
{
  "sessionid": "paste-sessionid",
  "csrftoken": "paste-csrftoken",
  "ds_user_id": "paste-numeric-id"
}
```

These also work:

- A [Cookie-Editor](https://cookie-editor.com/) (or similar) JSON export of the Instagram cookies.
- Playwright storage state (`{ "cookies": [ ... ] }`).
- A cookie header: `sessionid=...; csrftoken=...; ds_user_id=...`.

Postiz checks the session with Instagram, then saves the account name, handle, and avatar. The cookies are stored with the same encryption as other channel credentials.

`ds_user_id` is the numeric id, not the @username. Paste only Instagram cookies, not an export of every site in the browser.

## Chromium

Publishing opens headless Chromium with those cookies. The Docker image built from `Dockerfile.dev` installs Chromium. Set the cache path if you install it yourself:

```bash
export PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
pnpm exec playwright install --with-deps chromium
```

Optional environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `INSTAGRAM_BROWSER_HEADLESS` | `true` | Set to `false` only on a machine with a display. |
| `INSTAGRAM_BROWSER_USER_AGENT` | a desktop Chrome UA | Set this to the browser you copied the cookies from if Instagram immediately asks for a checkpoint. |

Hide the channel with `HIDDEN_PROVIDERS=instagram-browser` (comma-separated, same as other providers).

## When a post fails

- **Session expired / logged out** — export a new session and reconnect the channel.
- **Checkpoint or 2FA** — finish the prompt in your own browser, export a new session, and reconnect.
- **Not confirmed** — look at the Instagram account before posting again, so you do not publish the same media twice.
