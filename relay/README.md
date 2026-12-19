# "Missed one" relay

Listeners don't have GitHub logins, so when someone taps **Missed one** the app sends the song here, and this small Cloudflare Worker turns it into a fix request on this repo: one open issue per song, labelled `missed-one`, with a line for each tap.

The Bleepify program on the PC (see `align/README.txt` in the main repo) picks those issues up, records the whole song in YouTube Music, checks all of it for swears (including ones the lyrics leave out), fixes the timings and pushes them to `songs/`. The commit says `Fixes #N`, so the issue closes itself, and the apps get the new timings on their next update.

**What a tap sends:** song title, artist, length, the moment in the song (if known), the nearest swear word the app expected (if any), whether that song had exact or estimated timing, and the app version. Nothing about the listener. The IP address is only used for the rate limit (1 tap a minute) and is never stored or posted.

**Limits:** 1 tap a minute from one address, at most 200 new songs (issues) a day across everyone, and at most 25 reports on one song. A tap that's refused for a limit is kept by the app and sent again later.

## Set it up (once, about 10 minutes, free)

1. **A GitHub token that can only open issues here.** GitHub > Settings > Developer settings > Fine-grained tokens > Generate new token:
   - Repository access: *Only select repositories* > `bleepify-lyrics`
   - Permissions: **Issues: Read and write** (nothing else)
   - Pick the longest expiry you're comfortable with, and put a reminder in your calendar to renew it.
2. **Create the `missed-one` label** on this repo (Issues > Labels > New label). The worker adds it to every request.
3. **Deploy the worker** (needs Node.js 18+ and a free Cloudflare account):
   ```
   cd relay
   npx wrangler login
   npx wrangler kv namespace create CAP     (paste the id it prints into wrangler.toml, under [[kv_namespaces]])
   npx wrangler deploy
   npx wrangler secret put GITHUB_TOKEN     (paste the token from step 1)
   ```
   `wrangler deploy` prints the address, e.g. `https://bleepify-relay.<you>.workers.dev`.
4. **Tell the apps where it is:** put that address in `relay/url.txt` (one line), commit and push to `main`. It's published in `index.json`, so the apps pick it up on their next update without a new release. To turn the relay off, delete the file.

Check it: `curl https://bleepify-relay.<you>.workers.dev/` should answer `{"ok":true,...}`.

## Files

| File | What it is |
|---|---|
| `worker.js` | The worker: checks each tap, finds or opens the song's issue, adds the report |
| `worker.test.js` | `node relay/worker.test.js` (GitHub is faked, no network); runs in the publish workflow |
| `wrangler.toml` | Cloudflare settings (name, rate limit, daily cap) |
| `url.txt` | The deployed address, published to the apps (absent until you deploy) |

The PC reads each issue's hidden `<!-- bleepify-request {...} -->` and `<!-- bleepify-report {...} -->` lines, so please don't edit those out.
