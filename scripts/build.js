#!/usr/bin/env node
// node scripts/build.js [--out dist]
// Checks every record in songs/ and writes the files the apps download:
//   index.json   { v, updated, count, songs: { key: [[duration, path, updated], ...] } }
//   bundle.json  every record in one file (the Android app keeps a copy for offline use)
//   songs/...    the records themselves
// Fails if a record is malformed or carries lyric text (only swear words may appear).
'use strict';
const fs = require('fs'), path = require('path');
const L = require('./lib.js'); // copy of bleepify/extension/lib.js
const root = path.join(__dirname, '..');
const outArg = process.argv.indexOf('--out');
const out = outArg > 0 ? path.resolve(process.argv[outArg + 1]) : null;
const MASK = '•';
const errors = [];
const songs = {};
const all = [];
let newest = 0;

const num = x => typeof x === 'number' && isFinite(x) && x >= 0 && x < 7200;
for (const fn of fs.readdirSync(path.join(root, 'songs')).filter(f => f.endsWith('.json')).sort()) {
  const where = 'songs/' + fn;
  let r;
  try { r = JSON.parse(fs.readFileSync(path.join(root, where), 'utf8')); } catch (e) { errors.push(`${where}: not valid JSON (${e.message})`); continue; }
  const bad = m => errors.push(`${where}: ${m}`);
  if (r.v !== L.COMMUNITY_VERSION) { bad('unsupported version ' + r.v); continue; }
  if (typeof r.key !== 'string' || !/^[a-z0-9]*\|[a-z0-9]*$/.test(r.key)) { bad('bad key'); continue; }
  if (r.title && r.artist && L.timingKey(r.title, r.artist) !== r.key) bad(`key should be ${L.timingKey(r.title, r.artist)}`);
  if (!num(r.duration) || r.duration < 10) bad('bad duration');
  if (!Array.isArray(r.lines) || !r.lines.length) { bad('no lines'); continue; }
  for (const k of Object.keys(r)) if (!['v', 'key', 'title', 'artist', 'duration', 'source', 'lyricsSource', 'lrclibId', 'ttml', 'updated', 'lines'].includes(k)) bad('unknown field ' + k);
  let timed = 0;
  r.lines.forEach((l, i) => {
    const at = `line ${i + 1}`;
    for (const k of Object.keys(l)) if (!['t', 'h', 'n', 'w', 'e', 'm', 's'].includes(k)) bad(`${at}: unknown field ${k} (lyric text isn't allowed)`);
    if (!num(l.t) || typeof l.h !== 'string' || !/^[0-9a-f]{8}$/.test(l.h) || !Number.isInteger(l.n) || l.n < 0) bad(`${at}: needs t, h, n`);
    if (l.w != null) {
      if (!Array.isArray(l.w) || l.w.length !== l.n || !l.w.every(x => x === null || num(x))) bad(`${at}: w must have n entries (times or null)`);
      else timed += l.w.filter(x => x != null).length;
    }
    if (l.e != null && !num(l.e)) bad(`${at}: bad e`);
    if (l.s != null) {
      const masked = String(l.m || '').split(' ');
      if (!Array.isArray(l.s) || !l.s.length || !l.s.every(j => Number.isInteger(j) && l.w && l.w[j] != null && masked[j] && masked[j] !== MASK)) bad(`${at}: s must list swears (word indexes) that have a time`);
    }
    if (l.m != null) {
      const toks = String(l.m).split(' ');
      if (toks.length !== l.n) bad(`${at}: m must have n words`);
      for (const t of toks) if (t !== MASK && !L.isProfane(t, { mild: true })) bad(`${at}: "${t}" isn't a swear; other words must be masked as ${MASK}`);
    }
  });
  if (!timed) bad('no word times');
  (songs[r.key] = songs[r.key] || []).push([r.duration, where, r.updated || 0]);
  newest = Math.max(newest, r.updated || 0);
  all.push(r);
}
if (errors.length) {
  console.error(errors.slice(0, 200).join('\n'));
  console.error(`\n${errors.length} problem(s).`);
  process.exit(1);
}
// Where the apps send "Missed one" taps (relay/url.txt, written once the relay is deployed)
let relay = null;
try { relay = fs.readFileSync(path.join(root, 'relay', 'url.txt'), 'utf8').trim() || null; } catch (e) {}
if (relay && !/^https:\/\/[a-z0-9.-]+(\/[a-z0-9._\/-]*)?$/i.test(relay)) { console.error('relay/url.txt must be one https URL'); process.exit(1); }
// The key the apps send with each tap (relay/key.txt, the same text as the worker's APP_KEY secret).
// Public on purpose: it only turns away scripts that find the relay's address on their own.
let relayKey = null;
try { relayKey = fs.readFileSync(path.join(root, 'relay', 'key.txt'), 'utf8').trim() || null; } catch (e) {}
if (relayKey && !/^[A-Za-z0-9_-]{16,128}$/.test(relayKey)) { console.error('relay/key.txt must be 16-128 letters, digits, _ or -'); process.exit(1); }
const index = Object.assign({ v: L.COMMUNITY_VERSION, updated: newest, count: all.length }, relay ? { relay } : {}, relay && relayKey ? { relayKey } : {}, { songs });
console.log(`${all.length} songs OK.`);
if (out) {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'songs'), { recursive: true });
  fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify(index));
  fs.writeFileSync(path.join(out, 'bundle.json'), JSON.stringify({ v: L.COMMUNITY_VERSION, updated: newest, songs: all }));
  for (const r of Object.values(songs).flat()) fs.copyFileSync(path.join(root, r[1]), path.join(out, r[1]));
  fs.writeFileSync(path.join(out, '.nojekyll'), '');
  console.log('Wrote ' + out);
}
