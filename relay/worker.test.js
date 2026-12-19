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
globalThis.fetch = async (url, init) => {
  const u = new URL(url); calls.push([init && init.method || 'GET', u.pathname]);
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
// daily cap on new songs
const store = new Map();
const kv = { get: async k => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); } };
const capEnv = { GITHUB_TOKEN: 't', CAP: kv, DAILY_NEW: '2' };
const postCap = b => worker.fetch(new Request('https://relay.example/missed', { method: 'POST', body: JSON.stringify(b) }), capEnv);
issues = [];
assert.equal((await postCap({ ...good, key: 'a|x' })).status, 200);
issues = [];
assert.equal((await postCap({ ...good, key: 'b|x' })).status, 200);
issues = [];
assert.equal((await postCap({ ...good, key: 'c|x' })).status, 429, 'third new song today is refused');
issues = [{ number: 9, comments: 0, body: issueFor(validate({ ...good, key: 'd|x' }).req).body }];
assert.equal((await postCap({ ...good, key: 'd|x' })).status, 200, 'a song with an open issue still counts');
assert.equal((await worker.fetch(new Request('https://relay.example/missed', { method: 'POST', body: '{}' }), {})).status, 503);
console.log('relay tests OK');
