// Shared logic: word lists, LRC parsing, word-timing estimation.
// Works in the browser (window.Bleepify) and in Node (module.exports) for testing.
(function (root) {
  'use strict';

  // Matched if the normalized word CONTAINS one of these (catches -ing, -er, mother-, etc.)
  const STRONG_SUBSTRINGS = ['fuck', 'shit', 'bitch', 'cunt', 'motherf'];

  // Matched if the normalized word STARTS WITH one of these.
  const STRONG_PREFIXES = ['nigg', 'asshole', 'dickhead', 'pussy', 'faggot', 'whore', 'goddamn', 'bullshit'];

  // Matched only as exact whole words (to avoid hits like "class", "Dickens", "cocktail").
  const STRONG_EXACT = [
    'ass', 'asses', 'dick', 'dicks', 'cock', 'cocks', 'slut', 'sluts', 'hoe', 'hoes', 'ho', 'hos',
    'bastard', 'bastards', 'twat', 'prick', 'pricks', 'tits', 'titties', 'jizz', 'cum',
    'fag', 'fags', 'skank', 'thot', 'thots', 'goddam', 'goddamnit', 'nutsack', 'wank', 'wanker'
  ];

  // Optional "mild" tier (off by default, matches typical radio edits).
  const MILD_EXACT = [
    'damn', 'damned', 'dammit', 'damnit', 'hell', 'crap', 'crappy', 'piss', 'pissed', 'pissin', 'pissing', 'sucks'
  ];

  // Common ways lyric sites spell around a swear (no symbols involved).
  const EVASIONS = [
    'fck', 'fk', 'fkn', 'fckn', 'fckin', 'fcking', 'fuk', 'fuks', 'fukin', 'fuking', 'fuq', 'fvck', 'fvcking',
    'phuck', 'phuk', 'phucking', 'sht', 'shyt', 'btch', 'biatch', 'beotch', 'mf', 'mfs', 'mfer', 'mfers',
    'effing', 'effin', 'expletive', 'expletives', 'censored', 'bleep', 'bleeped'
  ];
  // Base words a censored spelling (f-ck, f—k, sh#t, b@tch, n***a…) is checked against.
  const CENSOR_BASES = ['fuck', 'shit', 'bitch', 'cunt', 'ass', 'asshole', 'dick', 'cock', 'pussy', 'nigga', 'nigger',
    'whore', 'slut', 'bastard', 'motherfucker', 'motherfucking', 'bullshit', 'goddamn', 'fag', 'faggot', 'twat'];
  const CENSOR_BASES_MILD = ['damn', 'hell', 'piss', 'crap'];
  const SUFFIX = '(?:s|es|ed|er|ers|ing|in|a|as|y)?';
  const CENSOR_CHARS = /[*#@$%_\-\u2010-\u2015\u2212]/;

  // Token with letters and censor symbols, e.g. "f-ck", "f—k", "sh#t", "f***ing", "f—".
  // Stars always mean censoring; other symbols only count if the shape fits a swear
  // (so "well-known" or "x-ray" are left alone).
  function isCensoredSwear(raw, mild) {
    let t = raw.toLowerCase().replace(/[\u2018\u2019]/g, "'")
      .replace(/^[\s"'(\[{\u201c\u201d\u00bf\u00a1]+/, '')
      .replace(/[\s"'),.;:?!\]}\u201c\u201d]+$/, '');
    if (!t) return false;
    if (/^[*#@$%]{3,}$/.test(t)) return true;                  // "****": a fully bleeped word
    if (!/[a-z]/.test(t) || !CENSOR_CHARS.test(t)) return false;
    if (t.includes('*')) return true;                             // "f***", "n****", "sh*t"
    const pattern = t.replace(/'/g, '').split(/([*#@$%_\-\u2010-\u2015\u2212]+)/)
      .map(seg => !seg ? '' : CENSOR_CHARS.test(seg) ? '[a-z]{1,8}' : seg.replace(/[^a-z]/g, ''))
      .join('');
    if (!pattern || pattern === '[a-z]{1,8}') return false;
    const re = new RegExp('^' + pattern + SUFFIX + '$');
    return CENSOR_BASES.some(b => re.test(b)) || (mild && CENSOR_BASES_MILD.some(b => re.test(b)));
  }

  function normalize(token) {
    return token
      .toLowerCase()
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[^a-z*]/g, ''); // keep letters and * (for pre-censored lyrics like f**k)
  }

  function isProfane(token, opts) {
    opts = opts || {};
    const w = normalize(token);
    if (opts.allow && w && opts.allow.has(w)) return false;
    if (/^[^a-z]*$/.test(w) && !/[*#@$%]{3,}/.test(token)) return false;
    // Pre-censored words like "f**k", "n****", "sh*t", "f-ck", "f—k", "****"
    if (isCensoredSwear(token, opts.mild)) return true;
    if (EVASIONS.includes(w)) return true;
    if (STRONG_SUBSTRINGS.some(s => w.includes(s))) return true;
    if (STRONG_PREFIXES.some(p => w.startsWith(p))) return true;
    if (STRONG_EXACT.includes(w)) return true;
    if (opts.mild && MILD_EXACT.includes(w)) return true;
    if (opts.custom && opts.custom.some(c => c && (w === c || (c.endsWith('*') && w.startsWith(c.slice(0, -1)))))) return true;
    return false;
  }

  // Rough English syllable count; good enough to place a word within a line.
  function syllables(token) {
    let w = token.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[^a-z']/g, '');
    w = w.replace(/'/g, '');
    if (!w) return 0.5; // punctuation-ish or censored token, give it a little weight
    if (w.length <= 3) return 1;
    let extra = 0;
    if (/(?:ch|sh|s|x|z|g|c)es$/.test(w)) extra = 1;            // "bitches", "kisses": the -es is sung
    else if (/[^aeiouy]le$/.test(w)) extra = 1;                  // "little", "bottle"
    w = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
    const groups = w.match(/[aeiouy]{1,2}/g);
    return Math.max(1, (groups ? groups.length : 1) + extra);
  }

  // Short, unstressed words that are sung quickly.
  const FUNCTION_WORDS = new Set(('a an the to of in on at by for and or but so as is am are was be it its ' +
    "i im i'm me my you ya your we us our he him his she her they them their this that than then with from " +
    "if do don't dont not no oh uh yeah ay ayy like just got get gon gonna wanna can't cant").split(' '));

  // Default timing model, tuned against LRCLIB entries that carry real per-word timestamps.
  const TIMING = {
    fnWeight: 0.9,    // weight of a function word relative to its syllables
    punctPause: 1,    // pause (in syllables) after a comma or similar
    holdLast: 0,      // the last word of a line is held this many extra syllables
    lead: 0,          // seconds between a line's timestamp and its first word
    fill: 0.9,        // share of the gap to the next line a line can fill
    paceScale: 1,     // a line followed by a pause takes this times its syllables / pace...
    gapShare: 0,      // ...plus this share of the rest of the pause (held notes, slower delivery)
    // Padding that follows the estimate's uncertainty, which grows with how far into the line a
    // word is, faster on lines followed by a pause (their real length is unknown, and the words
    // usually come later than estimated). pad = min(max, base + k * secondsIntoLine).
    // Tuned on 380 word-synced songs for the most words covered at the same total muted time
    // as the old fixed padding: one preset per window size (padScale).
    adaptive: true,
    padPresets: [
      { scale: 0.5, base: 0.18, kBeforeSpan: 0.2, kAfterSpan: 0.1, kBeforePace: 0.2, kAfterPace: 0.1, max: 0.8 },  // Tight
      { scale: 1.0, base: 0.30, kBeforeSpan: 0.3, kAfterSpan: 0.2, kBeforePace: 0.3, kAfterPace: 0.6, max: 1.6 },  // Normal (Chrome)
      { scale: 1.4, base: 0.50, kBeforeSpan: 0.3, kAfterSpan: 0.2, kBeforePace: 0.3, kAfterPace: 0.8, max: 2.0 }   // Wide
    ]
  };

  // How long each token takes to sing, in "syllable units", and the pause after it.
  function tokenWeights(tokens, T) {
    return tokens.map((tok, j) => {
      const w = tok.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[^a-z']/g, '');
      let d = syllables(tok);
      if (FUNCTION_WORDS.has(w) || FUNCTION_WORDS.has(w.replace(/'/g, ''))) d *= T.fnWeight;
      if (j === tokens.length - 1) d += T.holdLast;
      const pause = j < tokens.length - 1 && /[,;:\u2013\u2014]$|\.\.\.$|\u2026$/.test(tok) ? T.punctPause : 0;
      return { d, pause };
    });
  }

  // Parse LRC text: "[01:23.45] line" (multiple tags per line allowed). Enhanced LRC
  // ("[01:23.45] <01:23.45> word <01:23.90> word") also gives each word's real start time,
  // kept as line.wordTimes (one entry per token, null where unknown).
  function parseWordTags(text, shift) {
    if (!/<\d+:\d+(?:\.\d+)?>/.test(text)) return { text, wordTimes: null };
    const parts = text.split(/(<\d+:\d+(?:\.\d+)?>)/);
    const toks = [], times = [];
    let cur = null, endTime = null;
    for (const part of parts) {
      const m = /^<(\d+):(\d+(?:\.\d+)?)>$/.exec(part);
      if (m) { cur = parseInt(m[1], 10) * 60 + parseFloat(m[2]) - shift; endTime = cur; continue; }
      const words = part.split(/\s+/).filter(Boolean);
      words.forEach((w, k) => { toks.push(w); times.push(k === 0 ? cur : null); });
      if (words.length) endTime = null;
    }
    const clean = toks.join(' ');
    return { text: clean, wordTimes: times.some(t => t != null) ? times : null, endTime };
  }

  function parseLRC(lrc) {
    const out = [];
    let offsetMs = 0;
    const om = /\[offset:\s*([+-]?\d+)\]/i.exec(lrc || '');
    if (om) offsetMs = parseInt(om[1], 10) || 0;
    for (const raw of (lrc || '').split(/\r?\n/)) {
      const tagRe = /\[(\d+):(\d+(?:\.\d+)?)\]/g;
      const times = [];
      let m, lastIndex = 0;
      while ((m = tagRe.exec(raw))) {
        times.push(parseInt(m[1], 10) * 60 + parseFloat(m[2]));
        lastIndex = tagRe.lastIndex;
      }
      if (!times.length) continue;
      const rest = raw.slice(lastIndex).trim();
      for (const t of times) {
        const shift = offsetMs / 1000;
        const wt = parseWordTags(rest, shift + (times.length > 1 ? times[0] - t : 0));
        const line = { time: t - shift, text: wt.text };
        if (wt.wordTimes) line.wordTimes = wt.wordTimes;
        if (wt.endTime != null) line.wordEnd = wt.endTime;
        out.push(line);
      }
    }
    out.sort((a, b) => a.time - b.time);
    return out;
  }

  /**
   * Turn timed lines into mute windows for flagged words.
   * Line-level LRC only tells us when a line starts, so each word's time is estimated
   * from its syllable position within the line, then padded.
   */
  // Normalized line text: identical lines (e.g. a repeated chorus) share fixes.
  function lineKey(text) {
    return (text || '').toLowerCase().replace(/[^a-z0-9*]/g, '');
  }

  // A line written entirely in parentheses is a background / ad-lib vocal.
  function isBackgroundLine(text) {
    return /^\s*\(.*\)\s*$/.test(text || '');
  }

  const DEFAULTS = {
    padBefore: null,          // seconds; null = automatic from the song's pace
    padAfter: null,
    maxSecPerSyllable: 0.45,  // slowest pace assumed (caps lines followed by long gaps)
    defaultPace: 3.5,         // syllables/sec when a song has too few lines to measure
    wordShift: null,          // fn(lineKey, wordIdx) -> seconds: saved tap-to-correct fixes
    wordFix: null,            // fn(lineKey, wordIdx) -> {t: absolute start, w: extra padding} (Android)
    songShift: 0,             // seconds applied to words without their own fix
    stretch: 0,               // learned: words land (1 + stretch) times further into the line
    padScale: 1,              // multiplies the automatic padding (Chrome 1; Android Tight 0.5)
    maxSyllablesPerSec: 7,    // faster than this is implausible -> the next line must overlap
    overlapPad: null,         // extra padding when lines overlap (duets); null = from pace
    parenPad: null,           // extra padding for (parenthesized) ad-libs; null = from pace
    mergeGap: 0.8,            // join mutes separated by less than this
    sameLineMergeGap: 1.2,    // join mutes within one line separated by less than this
    timing: null,             // overrides for TIMING (benchmarks)
    mild: false,
    custom: [],
    allow: new Set()
  };

  /**
   * Estimate when every word of every line is sung. Lines with real word timestamps
   * (enhanced LRC) use them; otherwise each word is placed by its share of the line's
   * singing time (syllables, quick function words, a held last word, pauses at commas).
   */
  function estimateWords(lines, duration, opts) {
    opts = Object.assign({}, DEFAULTS, opts || {});
    const T = Object.assign({}, TIMING, opts.timing || {});
    const songEnd = (t) => (isFinite(duration) && duration > t ? duration : t + 6);

    const info = lines.map(l => {
      const tokens = (l.text || '').split(/\s+/).filter(Boolean);
      const wts = tokenWeights(tokens, T);
      const total = wts.reduce((a, w) => a + w.d + w.pause, 0) || 1;
      return { tokens, wts, total, background: isBackgroundLine(l.text) };
    });

    // Does line k start while line i is presumably still being sung? ("Too fast" is
    // judged against the song's own pace once it's known.)
    let overlapRateFor = () => opts.maxSyllablesPerSec;
    function overlaps(i, k) {
      if (info[k].background) return true;
      const gap = lines[k].time - lines[i].time;
      return gap < info[i].total / overlapRateFor(i);
    }

    // Measure the singing pace from lines sung back-to-back: syllables divided by the time
    // until the next line. Lines followed by a pause give a low (wrong) rate, so take a high
    // percentile. Rates above 9 syll/s mean two vocals overlapping, so they're ignored.
    // Pace is measured per SECTION (the ~3 lines before and after each line), because songs
    // change pace: a fast rap verse, a slow sung chorus, a featured artist.
    const lineRate = lines.map(() => null);
    for (let i = 0; i < lines.length; i++) {
      if (info[i].total < 3 || info[i].background || !info[i].tokens.length) continue;
      for (let k = i + 1; k < lines.length; k++) {
        if (!info[k].tokens.length) break;
        if (info[k].background) continue;
        const g = lines[k].time - lines[i].time;
        const r = info[i].total / g;
        if (g > 0.3 && r <= 9) lineRate[i] = r;
        break;
      }
    }
    const p75 = arr => { const a = arr.slice().sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.floor(a.length * 0.75))]; };
    const clampPace = v => Math.min(8, Math.max(1 / opts.maxSecPerSyllable, v));
    const allRates = lineRate.filter(r => r != null);
    const songPace = clampPace(allRates.length >= 4 ? p75(allRates) : opts.defaultPace);
    const RADIUS = 3;
    const linePace = lines.map((_, i) => {
      const near = [];
      for (let k = Math.max(0, i - RADIUS); k <= Math.min(lines.length - 1, i + RADIUS); k++) {
        if (lineRate[k] != null && Math.abs(lines[k].time - lines[i].time) <= 25) near.push(lineRate[k]);
      }
      return near.length >= 3 ? clampPace(p75(near)) : songPace;
    });
    overlapRateFor = i => Math.max(opts.maxSyllablesPerSec, linePace[i] * 1.6);

    const stretch = Math.max(-0.3, Math.min(0.3, opts.stretch || 0));
    const out = lines.map((line, i) => {
      const { tokens, wts, total, background } = info[i];
      const res = { tokens, words: [], pace: linePace[i], overlapped: background, background, exact: false };
      if (!tokens.length) return res;

      // The line runs until the next line that does NOT overlap it. Lines that overlap
      // (second singer, background vocals) no longer cut this line short.
      let endTime = songEnd(line.time);
      const explicitEnd = isFinite(line.end) && line.end > line.time;
      if (explicitEnd) {
        endTime = line.end; // source gives an explicit end time (YouTube Music)
        for (let k = i + 1; k < lines.length && lines[k].time < line.end - 0.2; k++) {
          if (info[k].tokens.length) res.overlapped = true;
        }
      } else {
        for (let k = i + 1; k < lines.length; k++) {
          if (!info[k].tokens.length) { endTime = lines[k].time; break; } // blank line = pause
          if (overlaps(i, k)) { res.overlapped = true; continue; }
          endTime = lines[k].time;
          break;
        }
      }
      // Also uncertain if this line itself started on top of the previous one
      if (i > 0 && info[i - 1].tokens.length && (isFinite(lines[i - 1].end) ? line.time < lines[i - 1].end - 0.2 : overlaps(i - 1, i))) res.overlapped = true;

      const lead = Math.min(T.lead, 0.3);
      const t0 = line.time + lead;
      const span = Math.max(0.3, endTime - t0);
      const room = explicitEnd ? span : span * T.fill;
      const byPace = (total / linePace[i]) * T.paceScale;
      const singDur = Math.min(room, byPace + T.gapShare * Math.max(0, room - byPace));
      res.paceLimited = !explicitEnd && singDur < room - 0.05; // a pause follows: the line's real length is uncertain
      let cum = 0;
      tokens.forEach((tok, j) => {
        const into = (cum / total) * singDur * (1 + stretch);
        const len = (wts[j].d / total) * singDur;
        res.words.push({ start: t0 + into, end: t0 + into + len });
        cum += wts[j].d + wts[j].pause;
      });

      // Real word timestamps, where the lyrics have them
      const wt = line.wordTimes;
      if (wt && wt.length === tokens.length) {
        res.exact = true;
        for (let j = 0; j < tokens.length; j++) {
          if (wt[j] == null) { res.exact = false; continue; }
          let next = null;
          for (let k = j + 1; k < tokens.length && next == null; k++) next = wt[k];
          if (next == null) next = isFinite(line.wordEnd) ? line.wordEnd : Math.min(endTime, wt[j] + 0.8);
          res.words[j] = { start: wt[j], end: Math.max(wt[j] + 0.08, Math.min(next, wt[j] + 1.2)), exact: true };
        }
      }
      return res;
    });
    out.songPace = songPace;
    out.linePace = linePace;
    return out;
  }

  function buildMuteWindows(lines, duration, opts) {
    opts = Object.assign({}, DEFAULTS, opts || {});
    const est = estimateWords(lines, duration, opts);
    const T = Object.assign({}, TIMING, opts.timing || {});
    const songPace = est.songPace, linePace = est.linePace;

    // Padding follows the pace: about two syllables' length on each side. Fast rap gets
    // tight mutes, slow sections get wider ones so the edges of a drawn-out word are covered.
    const sc = typeof opts.padScale === 'number' && opts.padScale > 0 ? opts.padScale : 1; // 0.5 = tight (Android default)
    const padFor = pace => sc * Math.min(0.9, Math.max(0.24, 1.6 / pace + 0.16)); // ~2 syllables each side at scale 1
    const linePad = linePace.map(padFor);
    // Adaptive padding preset closest to the window size
    const P = T.padPresets.reduce((a, b) => Math.abs(b.scale - sc) < Math.abs(a.scale - sc) ? b : a);

    const windows = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const e = est[i];
      if (!e.tokens.length) continue;
      const lk = lineKey(line.text);
      const autoPad = linePad[i];
      const padBefore = typeof opts.padBefore === 'number' ? opts.padBefore : autoPad;
      const padAfter = typeof opts.padAfter === 'number' ? opts.padAfter : autoPad;
      // Extra padding for overlapping/background vocals also scales with the pace
      const overlapPad = opts.overlapPad != null ? opts.overlapPad : autoPad;
      const parenPad = opts.parenPad != null ? opts.parenPad : autoPad * 1.4;
      const extra = e.overlapped ? overlapPad : 0;

      let inParen = e.background;
      e.tokens.forEach((tok, j) => {
        const opens = tok.includes('('), closes = tok.includes(')');
        const paren = inParen || opens;
        if (isProfane(tok, opts)) {
          const w = e.words[j];
          const exact = !!w.exact;
          // Exact timestamps need less padding (timing error is small), but keep some for word edges
          let pb = padBefore, pa = padAfter;
          if (exact) {
            pb = Math.min(padBefore, Math.max(0.12, padBefore * 0.6));
            pa = Math.min(padAfter, Math.max(0.12, padAfter * 0.6));
          } else if (T.adaptive && typeof opts.padBefore !== 'number') {
            const into = Math.max(0, w.start - line.time);
            const kb = e.paceLimited ? P.kBeforePace : P.kBeforeSpan, ka = e.paceLimited ? P.kAfterPace : P.kAfterSpan;
            pb = Math.min(P.max, P.base + kb * into);
            pa = Math.min(P.max, P.base + ka * into);
          }
          const more = exact ? 0 : extra + (paren && !e.background ? parenPad : 0);
          const fix = opts.wordFix ? opts.wordFix(lk, j) : null;
          const own = fix ? undefined : (opts.wordShift ? opts.wordShift(lk, j) : undefined);
          const shift = typeof own === 'number' ? own : (fix || exact ? 0 : (opts.songShift || 0));
          const len = w.end - w.start;
          const wordStart = fix && typeof fix.t === 'number' ? fix.t : w.start + shift;
          const wordEnd = wordStart + len;
          const widen = fix && typeof fix.w === 'number' ? fix.w : 0;
          const word = tok.replace(/[^\w*'-]/g, '');
          windows.push({ start: Math.max(0, wordStart - pb - more - widen), end: wordEnd + pa + more + widen,
            words: [word], line: line.text, lineIdx: i,
            item: { lineKey: lk, wordIdx: j, word, wordStart, estStart: w.start, lineStart: line.time,
              into: w.start - line.time, nWords: e.tokens.length, exact, fixed: !!fix || typeof own === 'number' } });
        }
        if (opens && !closes) inParen = true;
        if (closes) inParen = e.background;
      });
    }

    // Join windows that overlap or are too close to be worth unmuting in between
    windows.sort((a, b) => a.start - b.start);
    const merged = [];
    for (const w of windows) {
      const last = merged[merged.length - 1];
      const gap = last ? w.start - last.end : Infinity;
      const limit = last && last.lineIdxs.includes(w.lineIdx) ? Math.max(opts.mergeGap, opts.sameLineMergeGap) : opts.mergeGap;
      if (last && gap <= limit) {
        last.end = Math.max(last.end, w.end);
        last.words = last.words.concat(w.words);
        last.items.push(w.item);
        if (!last.lineIdxs.includes(w.lineIdx)) {
          last.lineIdxs.push(w.lineIdx);
          last.line += ' / ' + w.line;
        }
      } else {
        merged.push({ start: w.start, end: w.end, words: w.words.slice(), line: w.line, lineIdxs: [w.lineIdx], items: [w.item] });
      }
    }
    merged.pace = songPace;
    merged.pad = padFor(songPace);
    merged.linePace = linePace;
    merged.linePad = linePad;
    merged.exactWords = est.filter(l => l.exact).length;
    return merged;
  }


  // ---------- choosing LRCLIB lyrics (shared by the Chrome extension and the Android app) ----------
  const DURATION_TOLERANCE = 8; // seconds

  function normKey(s) {
    return (s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');
  }
  function baseTitle(t) {
    return (t || '').replace(/\s*[\(\[][^\)\]]*\b(remix|mix|edit|version|remaster(ed)?|rework|vip)\b[^\)\]]*[\)\]]/gi, '')
      .replace(/\s+-\s+.*\b(remix|mix|edit|version)\b.*$/i, '').trim();
  }
  function artistMatches(r, artist, primary) {
    const ra = normKey(r.artistName), a = normKey(artist), p = normKey(primary);
    return !p || ra.includes(p) || p.includes(ra) || (a && (ra.includes(a) || a.includes(ra)));
  }

  // The LRCLIB searches to run for a song: stage 1 in parallel, the fallback only if stage 1
  // found no synced lyrics. requireArtist: drop results by other artists.
  function lyricsQueries(title, artist, primaryArtist) {
    const main = primaryArtist || artist;
    const base = baseTitle(title);
    const stage1 = [
      { params: { track_name: title, artist_name: artist }, requireArtist: false },
      { params: { q: `${title} ${main}` }, requireArtist: true }
    ];
    if (primaryArtist && primaryArtist !== artist) stage1.push({ params: { track_name: title, artist_name: primaryArtist }, requireArtist: false });
    if (base && base !== title) stage1.push({ params: { track_name: base, artist_name: main }, requireArtist: false });
    return { stage1, fallback: { params: { track_name: base || title }, requireArtist: true } };
  }

  // Number of detectable swears in an entry's lyrics (censored copies score lower).
  function flaggedCount(r) {
    if (r._flagged != null) return r._flagged;
    let n = 0;
    for (const line of (r.syncedLyrics || '').split('\n')) {
      const text = line.replace(/\[[^\]]*\]/g, '');
      for (const tok of text.split(/\s+/)) if (tok && isProfane(tok, {})) n++;
    }
    return (r._flagged = n);
  }

  function pickLyrics(results, duration, ignoreTolerance, preferTitle) {
    const synced = results.filter(r => r.syncedLyrics && !r.instrumental);
    if (!synced.length) return null;
    const titleBonus = r => (preferTitle && normKey(r.trackName) === normKey(preferTitle) ? -1.5 : 0);
    const diffOf = r => (isFinite(duration) && duration ? Math.abs((r.duration || 0) - duration) : 0);
    // Entries that fit the song's length: prefer the most uncensored, then the closest length
    const fitting = synced.filter(r => diffOf(r) <= DURATION_TOLERANCE);
    if (fitting.length) {
      fitting.sort((a, b) => (flaggedCount(b) - flaggedCount(a)) || ((diffOf(a) + titleBonus(a)) - (diffOf(b) + titleBonus(b))));
      const best = fitting[0];
      return Object.assign({ durationDiff: diffOf(best), candidates: fitting.length, flagged: flaggedCount(best) }, best);
    }
    if (!ignoreTolerance) return null;
    let best = null, bestScore = Infinity;
    for (const r of synced) {
      const score = diffOf(r) + titleBonus(r);
      if (score < bestScore) { best = r; bestScore = score; }
    }
    return Object.assign({ durationDiff: diffOf(best), candidates: 1, flagged: flaggedCount(best) }, best);
  }

  function describeEntry(r) {
    return { id: r.id, track: r.trackName, artist: r.artistName, album: r.albumName, duration: r.duration,
      durationDiff: r.durationDiff, candidates: r.candidates || 1, flagged: r.flagged };
  }

  // Turn all LRCLIB results for a song into a verdict: found (with lyrics) or why not.
  function decideLyrics(results, errorMessage, q) {
    const { title, artist, primaryArtist, duration, allowMismatch } = q;
    const searched = { title, artist: primaryArtist || artist, duration: Math.round(duration || 0) };
    const picked = pickLyrics(results, duration, false, title);
    if (picked) return { ok: true, reason: 'found', syncedLyrics: picked.syncedLyrics, match: describeEntry(picked), searched };
    const closest = pickLyrics(results, duration, true, title);
    if (closest && allowMismatch) {
      return { ok: true, reason: 'found', forced: true, syncedLyrics: closest.syncedLyrics, match: describeEntry(closest), searched };
    }
    if (closest) {
      return { ok: false, reason: 'duration-mismatch', searched, candidate: describeEntry(closest),
        detail: `Found synced lyrics, but for a version ${Math.round(closest.durationDiff)}s ${closest.duration > duration ? 'longer' : 'shorter'} than this one (likely a different edit or video version).` };
    }
    if (results.some(r => r.instrumental)) return { ok: false, reason: 'instrumental', searched, detail: 'LRCLIB lists this track as instrumental.' };
    if (results.some(r => r.plainLyrics)) {
      // keep the closest-length plain lyrics: the PC program can time them from a recording
      const plain = results.filter(r => r.plainLyrics && !r.instrumental)
        .sort((x, y) => Math.abs((x.duration || 0) - (duration || 0)) - Math.abs((y.duration || 0) - (duration || 0)))[0];
      return { ok: false, reason: 'plain-only', searched, plainLyrics: plain ? plain.plainLyrics : '',
        detail: 'Lyrics exist, but without timestamps, so there is no way to know when to mute.' };
    }
    if (errorMessage && !results.length) return { ok: false, reason: 'error', searched, detail: 'Could not reach the lyrics service: ' + errorMessage };
    return { ok: false, reason: 'not-found', searched, detail: 'No lyrics for this song in the LRCLIB database.' };
  }

  // Clean up YouTube Music titles/artists for lyric lookup.
  function cleanTitle(t) {
    return (t || '')
      .replace(/\s*[\(\[][^\)\]]*(official|video|audio|lyric|visualizer|explicit|clean|remaster|hd|4k|mv)[^\)\]]*[\)\]]/gi, '')
      .replace(/\s*[\(\[]\s*(feat|ft|with)\.?\s[^\)\]]*[\)\]]/gi, '')
      .replace(/\s+(feat|ft)\.?\s.*$/i, '')
      .trim();
  }
  function cleanArtist(a) {
    return (a || '').replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim();
  }
  function primaryArtist(a) {
    return cleanArtist(a).split(/\s*(?:,|&| x | feat\.? | ft\.? | and )\s*/i)[0].trim();
  }

  // Index of the lyric line being sung at time t (or -1 before the first line).
  function lineAt(lines, t) {
    let idx = -1;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].time <= t) idx = i; else break;
    }
    return idx;
  }

  /**
   * Compare two timed versions of the same lyrics. Matches lines by text and returns the
   * median of (b.time - a.time), i.e. how much later source B places the lines than A.
   * Returns null if fewer than 3 lines match.
   */
  function compareTimings(a, b) {
    const key = t => (t || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const pool = new Map();
    b.forEach(l => { const k = key(l.text); if (k.length >= 6) { if (!pool.has(k)) pool.set(k, []); pool.get(k).push(l.time); } });
    const diffs = [];
    for (const l of a) {
      const times = pool.get(key(l.text));
      if (!times || !times.length) continue;
      // nearest occurrence (choruses repeat)
      let best = 0;
      for (let i = 1; i < times.length; i++) if (Math.abs(times[i] - l.time) < Math.abs(times[best] - l.time)) best = i;
      diffs.push(times.splice(best, 1)[0] - l.time);
    }
    if (diffs.length < 3) return null;
    diffs.sort((x, y) => x - y);
    return { offset: diffs[Math.floor(diffs.length / 2)], matches: diffs.length };
  }

  // ---------- word timing from the Bleepify aligner on the PC ----------
  // Same key as the aligner (server.py song_key): cleaned title | primary artist.
  function timingKey(title, artist) {
    return normKey(cleanTitle(title)) + '|' + normKey(primaryArtist(artist));
  }

  /**
   * Should word-timed lyrics (from the aligner or the free database) replace the lyrics we
   * found? Only if they carry word timing and their lines agree with ours: a different
   * version of the song would place lines elsewhere.
   */
  function acceptTimed(baseLines, timedLines) {
    const words = timedLines.reduce((n, l) => n + (l.wordTimes ? l.wordTimes.filter(t => t != null).length : 0), 0);
    if (!words) return { ok: false, reason: 'no word timing in it' };
    if (!baseLines || !baseLines.length) return { ok: true, words };
    const cmp = compareTimings(baseLines, timedLines);
    // Lines are stamped where they're really sung, which can be a second or two from the lyric
    // site's times; only a big, consistent difference means a different version
    if (cmp && Math.abs(cmp.offset) > 3.0) {
      return { ok: false, reason: `its lines are ${Math.abs(cmp.offset).toFixed(1)}s off from the lyrics (probably another version)`, offset: cmp.offset };
    }
    return { ok: true, words, offset: cmp ? cmp.offset : null };
  }

  // ---------- shared community timings (bleepify-lyrics repo) ----------
  // The shared repo holds word TIMES only, never lyric text: each line is identified by a hash
  // of its normalized text plus its word count, and the times are laid back onto the lyrics the
  // app already fetched (LRCLIB / YouTube Music). Lines whose text isn't known on the client
  // (e.g. a swear the lyric sheet left out) carry a masked copy: swears kept, other words "•".
  const COMMUNITY_VERSION = 1;
  const MASK = '•';

  function lineHash(text) {
    const s = (text || '').toLowerCase().replace(/[‘’]/g, "'").replace(/[^a-z0-9]/g, '');
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    return ('0000000' + h.toString(16)).slice(-8);
  }

  const tokensOf = text => (text || '').split(/\s+/).filter(Boolean);
  const r2 = t => Math.round(t * 100) / 100;

  /** Masked copy of a line: swears (mild ones too) kept, everything else replaced. Null if it has none. */
  function maskLine(text) {
    const toks = tokensOf(text);
    let any = false;
    const out = toks.map(t => { if (isProfane(t, { mild: true })) { any = true; return t; } return MASK; });
    return any ? out.join(' ') : null;
  }

  /** Word-timed lines (parseLRC output) -> a shareable song record without lyric text. */
  function toCommunity(timedLines, meta) {
    const lines = [];
    for (const l of timedLines || []) {
      const n = tokensOf(l.text).length; // 0: a blank line (end of the previous line, a pause)
      const out = { t: r2(l.time), h: lineHash(l.text), n };
      if (l.wordTimes && l.wordTimes.some(x => x != null)) {
        out.w = l.wordTimes.map(x => x == null ? null : r2(x));
        if (l.wordEnd != null) out.e = r2(l.wordEnd);
        const m = maskLine(l.text);
        if (m) out.m = m;
      }
      lines.push(out);
    }
    return Object.assign({ v: COMMUNITY_VERSION }, meta || {}, { lines });
  }

  /**
   * Lay a community record's word times onto the lyrics we have (baseLines may be null when the
   * song has no lyrics anywhere). Returns parseLRC-shaped lines, or null if nothing usable.
   */
  function communityLines(baseLines, song) {
    if (!song || !Array.isArray(song.lines) || song.v > COMMUNITY_VERSION) return null;
    const pool = new Map();
    song.lines.forEach((c, i) => { const k = c.h + ':' + c.n; if (!pool.has(k)) pool.set(k, []); pool.get(k).push(i); });
    const used = new Set();
    const base = (baseLines || []).map(b => ({ b, k: lineHash(b.text) + ':' + tokensOf(b.text).length }));
    // How far the community stamps sit from these lyrics overall (median of nearest matches)
    const diffs = [];
    for (const { b, k } of base) {
      const c = pool.get(k);
      if (!c) continue;
      let best = null;
      for (const i of c) if (best == null || Math.abs(song.lines[i].t - b.time) < Math.abs(song.lines[best].t - b.time)) best = i;
      if (Math.abs(song.lines[best].t - b.time) <= 4) diffs.push(song.lines[best].t - b.time);
    }
    diffs.sort((x, y) => x - y);
    const offset = diffs.length >= 3 ? diffs[Math.floor(diffs.length / 2)] : 0;

    // Each base line takes the nearest unused community line with the same text: first within
    // 2.5 s of where the overall offset puts it, then (for lines stamped further off) within 6 s
    const pick = new Array(base.length).fill(null);
    for (const limit of [2.5, 6]) {
      base.forEach(({ b, k }, bi) => {
        if (pick[bi] != null) return;
        let best = null, bestD = Infinity;
        for (const i of pool.get(k) || []) {
          if (used.has(i)) continue;
          const d = Math.abs(song.lines[i].t - (b.time + offset));
          if (d <= limit && d < bestD) { best = i; bestD = d; }
        }
        if (best != null) { pick[bi] = best; used.add(best); }
      });
    }
    const out = [];
    let matched = 0, inserted = 0, timedWords = 0;
    base.forEach(({ b }, bi) => {
      const best = pick[bi];
      if (best == null) {
        const l = { time: b.time + (Math.abs(offset) >= 0.1 ? offset : 0), text: b.text };
        if (b.wordTimes) { l.wordTimes = b.wordTimes; if (b.wordEnd != null) l.wordEnd = b.wordEnd; }
        out.push(l);
        return;
      }
      matched++;
      const c = song.lines[best];
      const l = { time: c.t, text: b.text };
      if (c.w) { l.wordTimes = c.w.slice(); if (c.e != null) l.wordEnd = c.e; timedWords++; }
      out.push(l);
    });
    // Lines the lyrics we have don't contain (left out of the lyric sheet, or no lyrics at all):
    // swear lines from their masked copy, and blank lines (pauses), which shape the estimates
    song.lines.forEach((c, i) => {
      if (used.has(i)) return;
      if (!c.n) { if (base.length) out.push({ time: c.t, text: '' }); return; }
      if (!c.m || !c.w || tokensOf(c.m).length !== c.w.length) return;
      out.push(c.e != null ? { time: c.t, text: c.m, wordTimes: c.w.slice(), wordEnd: c.e } : { time: c.t, text: c.m, wordTimes: c.w.slice() });
      inserted++;
    });
    if (!timedWords && !inserted) return null;
    out.sort((a, b) => a.time - b.time);
    out.matched = matched;
    out.inserted = inserted;
    return out;
  }

  function fmtLrcTime(t) {
    t = Math.max(0, t);
    const m = Math.floor(t / 60), s = t - m * 60;
    return String(m).padStart(2, '0') + ':' + (s < 10 ? '0' : '') + s.toFixed(2);
  }

  /** parseLRC-shaped lines -> enhanced LRC text (inverse of parseLRC). */
  function toLRC(lines) {
    return (lines || []).map(l => {
      const toks = tokensOf(l.text);
      const parts = toks.map((tok, j) => l.wordTimes && l.wordTimes[j] != null ? '<' + fmtLrcTime(l.wordTimes[j]) + '>' + tok : tok);
      let s = '[' + fmtLrcTime(l.time) + ']' + parts.join(' ');
      if (l.wordEnd != null) s += ' <' + fmtLrcTime(l.wordEnd) + '>';
      return s;
    }).join('\n');
  }

  /** Same as communityLines, as enhanced LRC text (for the Android app). "" if nothing usable. */
  function communityLRC(baseLines, song) {
    const l = communityLines(baseLines, song);
    return l ? toLRC(l) : '';
  }

  /** Pick a song's record from the community index: { key: [[duration, path, updated], ...] }. */
  function communityPick(index, title, artist, duration) {
    const list = index && index.songs && index.songs[timingKey(title, artist)];
    if (!list || !list.length) return null;
    let best = null;
    for (const e of list) {
      const d = duration && e[0] ? Math.abs(e[0] - duration) : 0;
      if (d <= 3 && (!best || d < best.d)) best = { d, duration: e[0], path: e[1], updated: e[2] || 0 };
    }
    return best;
  }

  /** Prefilled "Report a lyric problem" issue on the shared lyrics repo (GitHub issue form). */
  function reportUrl(repo, info) {
    const i = info || {};
    const fmt = t => (t == null || !isFinite(t)) ? '' : Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
    const q = new URLSearchParams({
      template: 'lyric-problem.yml',
      title: `[${i.problemLabel || 'Lyric problem'}] ${i.title || ''} - ${i.artist || ''}`.slice(0, 200),
      song: i.title || '', artist: i.artist || '', duration: i.duration ? fmt(i.duration) + ` (${Math.round(i.duration)}s)` : '',
      at: fmt(i.at), problem: i.problem || '', word: i.word || '',
      key: i.duration ? `${timingKey(i.title, i.artist)}@${Math.round(i.duration)}` : timingKey(i.title, i.artist),
      details: i.details || '', app: i.app || ''
    });
    return `https://github.com/${repo}/issues/new?` + q.toString();
  }

  const api = { normKey, baseTitle, artistMatches, lyricsQueries, flaggedCount, pickLyrics, describeEntry, decideLyrics, lineKey, compareTimings, isBackgroundLine, isProfane, syllables, parseLRC, buildMuteWindows, estimateWords, TIMING, timingKey, acceptTimed, cleanTitle, cleanArtist, primaryArtist, normalize, lineAt,
    COMMUNITY_VERSION, lineHash, maskLine, toCommunity, communityLines, communityLRC, communityPick, toLRC, reportUrl };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Bleepify = api;
})(typeof window !== 'undefined' ? window : globalThis);
