// node relay/worker.test.js  (no network: GitHub is faked)
import assert from 'node:assert/strict';
import worker, { validate, parseRequest, issueFor } from './worker.js';

const good = { key: 'humble|kendricklamar', title: 'HUMBLE.', artist: 'Kendrick Lamar', duration: 177, at: 25.4, word: 'pussy', method: 'exact', app: 'Bleepify for Android 0.11.0' };
assert.equal(validate(good).ok, true);
assert.equal(validate({ ...good, key: 'Bad Key' }).ok, false);
assert.equal(validate({ ...good, duration: 5 }).ok, false);
assert.equal(validate({ ...good, at: 400 }).ok, false);
assert.equal(validate({ ...good, title: '' }).ok, false);
const v = validate({ ...good, title: '@octocat <b>hi</b> | `x`', word: 'f**k!<script>' }).req;
assert.ok(!v.title.includes('<') && !v.title.includes('|') && !v.title.includes('`') && v.title.includes('@\u200b'));
assert.equal(v.word, 'f**kscript');
const iss = issueFor(validate(good).req);
assert.deepEqual(parseRequest(iss.body), { key: good.key, title: good.title, artist: good.artist, duration: 177 });
assert.ok(!iss.body.replace(/<!--.*?-->/g, '').includes('pussy'), 'the readable line censors the word');
assert.equal(validate({ ...good, at: undefined }).req.at, null, 'the moment is optional');
assert.ok(iss.body.includes('"word":"pussy"'), 'the hidden line keeps it for the PC');

// fake GitHub
const calls = [];
let issues = [];
let openedToday = 0;
globalThis.fetch = async (url, init) => {
  const u = new URL(url); calls.push([init && init.method || 'GET', u.pathname]);
  if (u.pathname === '/search/issues') return new Response(JSON.stringify({ total_count: openedToday }), { status: 200 });
  if (u.pathname.endsWith('/issues') && (!init || !init.method)) return new Response(JSON.stringify(issues), { status: 200 });
  if (u.pathname.endsWith('/issues')) { const b = JSON.parse(init.body); const i = { number: 7, body: b.body, comments: 0 }; issues.push(i); return new Response(JSON.stringify(i), { status: 201 }); }
  if (u.pathname.endsWith('/comments')) return new Response('{}', { status: 201 });
  return new Response('nope', { status: 404 });
};
const env = { GITHUB_TOKEN: 't' };
const post = b => worker.fetch(new Request('https://relay.example/missed', { method: 'POST', body: JSON.stringify(b) }), env);
let r = await (await post(good)).json();
assert.deepEqual(r, { ok: true, issue: 7, created: true });
r = await (await post({ ...good, duration: 178, at: 60 })).json();
assert.deepEqual(r, { ok: true, issue: 7 }, 'same song (within 3 s) adds a report to the open issue');
assert.equal(calls.filter(c => c[1].endsWith('/comments')).length, 1);
issues[0].comments = 25;
r = await (await post(good)).json();
assert.equal(r.full, true);
assert.equal((await post({ nope: 1 })).status, 400);
assert.equal((await worker.fetch(new Request('https://relay.example/missed', { method: 'POST', body: '{}' }), {})).status, 503);

// daily limit on new songs (everyone together); taps for songs already open still go through
issues = []; openedToday = 200;
const created = calls.filter(c => c[0] === 'POST' && c[1].endsWith('/issues')).length;
let res = await post(good);
assert.equal(res.status, 429, 'no new song past the daily limit');
assert.equal(calls.filter(c => c[0] === 'POST' && c[1].endsWith('/issues')).length, created);
res = await worker.fetch(new Request('https://relay.example/missed', { method: 'POST', body: JSON.stringify(good) }), { ...env, DAILY_NEW_LIMIT: '500' });
assert.equal(res.status, 200, 'the limit can be raised in wrangler.toml');
openedToday = 1000; issues[0].comments = 0;
assert.equal((await post({ ...good, at: 80 })).status, 200, 'an already open song still takes reports');
openedToday = 0;

// app key: refused without it once APP_KEY is set; CORS lets the extension send the header
const keyed = { ...env, APP_KEY: 'k3y-for-the-apps-1234' };
const send = (h) => worker.fetch(new Request('https://relay.example/missed', { method: 'POST', headers: h, body: JSON.stringify(good) }), keyed);
assert.equal((await send({})).status, 403);
assert.equal((await send({ 'X-Bleepify-Key': 'wrong-key-for-the-app' })).status, 403);
assert.equal((await send({ 'X-Bleepify-Key': 'k3y-for-the-apps-1234' })).status, 200);
const pre = await worker.fetch(new Request('https://relay.example/missed', { method: 'OPTIONS' }), keyed);
assert.ok(pre.headers.get('Access-Control-Allow-Headers').includes('X-Bleepify-Key'));

// one address: the limiter is asked for each tap and a refusal is "slow down"
let asked = 0;
const limited = { ...env, LIMITER: { limit: async () => ({ success: ++asked < 2 }) } };
const tap = () => worker.fetch(new Request('https://relay.example/missed', { method: 'POST', headers: { 'CF-Connecting-IP': '203.0.113.9' }, body: JSON.stringify(good) }), limited);
assert.equal((await tap()).status, 200);
assert.equal((await tap()).status, 429);
console.log('relay tests OK');
