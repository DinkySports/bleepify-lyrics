// Bleepify "Missed one" relay (a Cloudflare Worker).
//
// The apps can't post to GitHub themselves (listeners have no GitHub login), so a "Missed one"
// tap is sent here and this turns it into a fix request on the bleepify-lyrics repo: one open
// issue per song (label "missed-one"), with one hidden report line per tap. The Bleepify
// program on the maintainer's PC reads those issues, records the song, fixes its swear timings
// and pushes them back to this repo, which closes the issue.
//
// What's sent: song title, artist, length, the moment in the song, the nearest swear word the
// app had (if any), how that song was timed and the app version. Nothing about the listener;
// the IP address is only used for the rate limit and is never stored or forwarded.
//
// Limits: one tap a minute from one address (LIMITER in wrangler.toml), at most DAILY_NEW_LIMIT
// new songs a day from everyone together, and only taps carrying the app key (APP_KEY secret,
// published to the apps in index.json; a speed bump against scripts that find this address, not
// a lock: anyone reading index.json or the app has it).
//
// Setup: see README.md in this folder.

export const REPO_DEFAULT = 'DinkySports/bleepify-lyrics';
export const LABEL = 'missed-one';
export const DAILY_NEW_DEFAULT = 200; // new fix requests (songs) a day, everyone together
const MAX_REPORTS_PER_ISSUE = 25; // after this many, more taps add nothing new
const DUR_TOL = 3;                 // seconds: the same version of a song

const clean = (s, n) => String(s == null ? '' : s)
  .normalize('NFC')
  .replace(/[\u0000-\u001f\u007f<>`|\\]/g, ' ')   // no markup, code or table breaking
  .replace(/@/g, '@\u200b')                        // never mention a GitHub user
  .replace(/\s+/g, ' ').trim().slice(0, n);

/** Checks a tap from an app. Returns { ok: true, req } or { ok: false, error }. */
export function validate(b) {
  if (!b || typeof b !== 'object') return { ok: false, error: 'expected a JSON object' };
  const title = clean(b.title, 150), artist = clean(b.artist, 120);
  const duration = Number(b.duration);
  const at = b.at == null || b.at === '' ? null : Number(b.at); // optional: the PC checks the whole song anyway
  const key = String(b.key || '');
  if (!title) return { ok: false, error: 'no title' };
  if (!/^[a-z0-9]{1,120}\|[a-z0-9]{0,80}$/.test(key)) return { ok: false, error: 'bad key' };
  if (!isFinite(duration) || duration < 20 || duration > 1800) return { ok: false, error: 'bad duration' };
  if (at != null && (!isFinite(at) || at < 0 || at > duration + 2)) return { ok: false, error: 'bad time' };
  const word = String(b.word || '').toLowerCase().replace(/[^a-z*'\-]/g, '').slice(0, 30);
  const method = ['exact', 'estimated', 'none'].includes(b.method) ? b.method : 'estimated';
  const app = clean(b.app, 60);
  return { ok: true, req: { key, title, artist, duration: Math.round(duration * 10) / 10, at: at == null ? null : Math.round(at * 100) / 100, word, method, app } };
}

const fmt = t => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
const censor = w => !w ? '' : w.length <= 2 ? w : w[0] + '*'.repeat(w.length - 1);

/** The hidden line the PC reads, plus a readable one. */
export function reportLine(r) {
  const data = { at: r.at, word: r.word || null, method: r.method, app: r.app || null };
  return `<!-- bleepify-report ${JSON.stringify(data)} -->\n` +
    (r.at == null ? '- Reported' : `- Heard at **${fmt(r.at)}**` + (r.word ? ` (near "${censor(r.word)}")` : ' (no swear expected here)')) +
    `, timing: ${r.method}` + (r.app ? `, ${r.app}` : '');
}

export function issueFor(r) {
  const meta = { key: r.key, title: r.title, artist: r.artist, duration: r.duration };
  return {
    title: `[Missed one] ${r.title} - ${r.artist}`.slice(0, 200),
    labels: [LABEL],
    body: `<!-- bleepify-request ${JSON.stringify(meta)} -->\n` +
      `A listener pressed **Missed one**: a swear got through. The Bleepify PC program picks this up, records the whole song, ` +
      `checks all of it for swears (including ones the lyrics leave out), fixes the timings and pushes them here, which closes this issue.\n\n` +
      `| | |\n|---|---|\n| Song | ${r.title} |\n| Artist | ${r.artist} |\n| Length | ${fmt(r.duration)} (${Math.round(r.duration)}s) |\n\nSong key: \`${r.key}@${Math.round(r.duration)}\`\n\n` +
      `Reports:\n\n` + reportLine(r)
  };
}

/** The request metadata in an issue body (also used by the PC side's tests). */
export function parseRequest(body) {
  const m = /<!-- bleepify-request (\{.*?\}) -->/.exec(body || '');
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch (e) { return null; }
}

async function gh(env, path, init) {
  const res = await fetch('https://api.github.com' + path, Object.assign({}, init, {
    headers: Object.assign({
      Authorization: 'Bearer ' + env.GITHUB_TOKEN,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'bleepify-relay'
    }, init && init.body ? { 'Content-Type': 'application/json' } : {})
  }));
  if (!res.ok) throw new Error(`GitHub ${res.status} on ${path}: ${(await res.text()).slice(0, 200)}`);
  return res.status === 204 ? null : res.json();
}

async function findOpen(env, repo, r) {
  for (let page = 1; page <= 5; page++) {
    const list = await gh(env, `/repos/${repo}/issues?state=open&labels=${LABEL}&per_page=100&page=${page}`);
    for (const i of list) {
      const m = parseRequest(i.body);
      if (m && m.key === r.key && Math.abs((m.duration || 0) - r.duration) <= DUR_TOL) return i;
    }
    if (list.length < 100) break;
  }
  return null;
}

/** How many fix requests were opened today (UTC), everyone together. */
async function openedToday(env, repo) {
  const day = new Date().toISOString().slice(0, 10);
  const q = encodeURIComponent(`repo:${repo} is:issue label:${LABEL} created:>=${day}`);
  const res = await gh(env, `/search/issues?q=${q}&per_page=1`);
  return res.total_count || 0;
}

/** Same length and contents, without leaking where they differ through timing. */
function sameKey(a, b) {
  a = String(a || ''); b = String(b || '');
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0;
}

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Bleepify-Key'
};
const reply = (status, obj) => new Response(JSON.stringify(obj), { status, headers: Object.assign({ 'Content-Type': 'application/json' }, cors) });

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/') return reply(200, { ok: true, service: 'bleepify-relay' });
    if (request.method !== 'POST' || url.pathname !== '/missed') return reply(404, { error: 'not found' });
    if (!env.GITHUB_TOKEN) return reply(503, { error: 'relay not configured' });
    if (env.APP_KEY && !sameKey(request.headers.get('X-Bleepify-Key'), env.APP_KEY)) return reply(403, { error: 'not from the app' });
    if (Number(request.headers.get('Content-Length') || 0) > 4096) return reply(413, { error: 'too big' });
    if (env.LIMITER) {
      const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
      const { success } = await env.LIMITER.limit({ key: ip });
      if (!success) return reply(429, { error: 'slow down' });
    }
    let body;
    try { body = JSON.parse((await request.text()).slice(0, 4096)); } catch (e) { return reply(400, { error: 'bad JSON' }); }
    const v = validate(body);
    if (!v.ok) return reply(400, { error: v.error });
    const r = v.req, repo = env.REPO || REPO_DEFAULT;
    try {
      const open = await findOpen(env, repo, r);
      if (!open) {
        const limit = Number(env.DAILY_NEW_LIMIT) || DAILY_NEW_DEFAULT;
        if (await openedToday(env, repo) >= limit) return reply(429, { error: 'daily limit reached, try tomorrow' });
        const i = await gh(env, `/repos/${repo}/issues`, { method: 'POST', body: JSON.stringify(issueFor(r)) });
        return reply(200, { ok: true, issue: i.number, created: true });
      }
      if (open.comments >= MAX_REPORTS_PER_ISSUE) return reply(200, { ok: true, issue: open.number, full: true });
      await gh(env, `/repos/${repo}/issues/${open.number}/comments`, { method: 'POST', body: JSON.stringify({ body: reportLine(r) }) });
      return reply(200, { ok: true, issue: open.number });
    } catch (e) {
      console.error(String(e));
      return reply(502, { error: 'could not reach GitHub' });
    }
  }
};
