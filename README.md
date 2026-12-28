# Bleepify Lyrics

Shared word timings for [Bleepify](https://github.com/DinkySports/bleepify), which mutes swears in YouTube Music and Spotify on Chrome and Android.

The Bleepify app and extension download these timings so that every user gets exact, hand-checked mute points, not only the people who recorded a song themselves.

## No lyrics live here

This repo holds **timings only**. Each record lists, for each line of a song:

| Field | Meaning |
|---|---|
| `t` | when the line is really sung (seconds) |
| `h` | a fingerprint of the line's text (FNV-1a of the lowercased letters and digits) |
| `n` | how many words the line has |
| `w` | when each word starts (`null` where unknown) |
| `e` | when the last timed word ends |
| `m` | lines with a swear only: the swear words, with every other word masked as `•` |
| `s` | lines with a swear only: which of those swears (word positions, counted from 0) have a reliable time, so the mute can be tighter. Left out where the time is shaky |

The app lays these times back onto the lyrics it already gets from LRCLIB or YouTube Music by matching fingerprints. Song lyrics are copyrighted, so pull requests that add lyric text are rejected by the checks.

## Fix requests ("Missed one")

When a listener presses **Missed one** (Android) or **Alt+Shift+B** (Chrome), the app sends the song to a small relay ([`relay/`](relay/)), which opens an issue here labelled `missed-one` (one per song, one line per tap). The maintainer's PC picks those up, records the whole song, checks all of it for swears (including ones the lyrics leave out) and commits the fixed timings here with `Fixes #N`, which closes the issue. Please don't edit the hidden `bleepify-request` / `bleepify-report` lines in those issues.

## Reporting a problem

Use **Report a problem** in the Bleepify popup (Chrome) or app (Android). It opens a prefilled issue here with the song, its length and the moment it went wrong. You can also [open one directly](../../issues/new/choose).

## Contributing timings

Timings come from the Bleepify aligner on a PC (see the main repo's `align/` folder):

1. Record and fix the song with the aligner and its word editor.
2. Export: `node tools/export-community.js --out <this repo>/songs` (from the bleepify repo).
3. Check: `node scripts/build.js`
4. Commit the changed files under `songs/` and open a pull request.

## Publishing

Every push to `main` is checked and published to GitHub Pages by `.github/workflows/publish.yml` (Settings > Pages > Source: **GitHub Actions**). The apps read:

- `index.json`: which songs exist (key → `[duration, path, updated]`)
- `songs/<file>.json`: one song, fetched when it starts playing
- `bundle.json`: everything, kept on the phone for offline use (e.g. in the car)

## Credits

Some records come from the [AMLL TTML DB](https://github.com/amll-dev/amll-ttml-db) (CC0), converted to timings only.
