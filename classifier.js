// Woxly Vocabulary Classification Engine
// Classifies spoken text into Simple (1), Common (2), Nearly Heavy (3), or Heavy (4).
// Also detects multi-word podcast idioms & scores unknown words using morphological signals.

import { SIMPLE_WORDS, COMMON_WORDS } from "./simple-common-words.js";
import { HEAVY_WORDS, HEAVY_PHRASES } from "./heavy-dictionary.js";

// Precompute sorted phrase list (longest first so "sunk cost fallacy" matches before "sunk cost")
const PHRASE_KEYS = Object.keys(HEAVY_PHRASES).sort((a, b) => b.length - a.length);

// Noise / caption tags like [Music], (applause), >>> etc.
const CAPTION_NOISE_RE = /\[[^\]]*\]|\([^)]*\)|♪+|>>+/g;
const URL_RE = /https?:\/\/\S+|www\.\S+/gi;
const WORD_RE = /[A-Za-z][A-Za-z'-]{1,}/g;

// Academic/advanced morphological roots & suffixes
const HEAVY_PREFIXES = [
  "pseudo", "quasi", "counter", "hyper", "ultra", "omni", "macro", "micro",
  "proto", "meta", "trans", "extra", "circum", "contra", "hetero", "homo",
  "mal", "bene", "equi", "poly", "mono", "pan", "sub", "retro", "intro", "inter"
];
const HEAVY_SUFFIXES = [
  "acious", "icious", "eous", "ious", "escent", "iferous", "esque", "phobia",
  "philia", "ocracy", "archy", "ology", "ometry", "ization", "isation",
  "ification", "mentary", "atory", "itory", "uous", "able", "ible", "ous",
  "ive", "ity", "ism", "ist", "ize", "ise", "ate", "ify", "ant", "ent",
  "ance", "ence", "tion", "sion", "ment", "ary", "ory", "ure"
];

export const LEVEL_META = {
  1: { key: "simple", label: "Simple", shortLabel: "Simple", color: "#34d399" },
  2: { key: "common", label: "Common", shortLabel: "Common", color: "#94a3b8" },
  3: { key: "nearly_heavy", label: "Nearly Heavy", shortLabel: "Near Heavy", color: "#fbbf24" },
  4: { key: "heavy", label: "Heavy", shortLabel: "Heavy", color: "#fb7185" }
};

export function cleanCaptionText(raw) {
  if (!raw) return "";
  return String(raw)
    .replace(CAPTION_NOISE_RE, " ")
    .replace(URL_RE, " ")
    .replace(/\u2019|\u2018/g, "'")
    .replace(/\u2014|\u2013/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function estimateSyllables(word) {
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (w.length <= 3) return 1;
  const trimmed = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "").replace(/^y/, "");
  const matches = trimmed.match(/[aeiouy]{1,2}/g);
  return matches ? Math.max(1, matches.length) : 1;
}

/**
 * Generates candidate base forms (lemmas) for a word so inflections like
 * "mitigating", "pragmatically", "paradoxes", "resilience" match reliably.
 */
export function getLemmaCandidates(rawWord) {
  const w = rawWord.toLowerCase().replace(/^['-]+|['-]+$/g, "").replace(/'s$/i, "");
  const out = [w];
  const push = (s) => {
    if (s && s.length >= 2 && !out.includes(s)) out.push(s);
  };

  if (w.endsWith("ies") && w.length > 4) push(w.slice(0, -3) + "y");
  if (w.endsWith("ied") && w.length > 4) push(w.slice(0, -3) + "y");
  if (w.endsWith("ing") && w.length > 4) {
    const stem = w.slice(0, -3);
    push(stem);
    push(stem + "e");
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) {
      push(stem.slice(0, -1));
    }
  }
  if (w.endsWith("ed") && w.length > 4) {
    const stem = w.slice(0, -2);
    push(stem);
    push(stem + "e");
    if (stem.length >= 3 && stem[stem.length - 1] === stem[stem.length - 2]) {
      push(stem.slice(0, -1));
    }
  }
  if (w.endsWith("ly") && w.length > 4) {
    const stem = w.slice(0, -2);
    push(stem);
    if (stem.endsWith("i")) push(stem.slice(0, -1) + "y");
    if (w.endsWith("ally") && w.length > 6) push(w.slice(0, -4));
  }
  if (w.endsWith("es") && w.length > 4) push(w.slice(0, -2));
  if (w.endsWith("s") && !w.endsWith("ss") && w.length > 3) push(w.slice(0, -1));
  if (w.endsWith("er") && w.length > 4) {
    push(w.slice(0, -2));
    push(w.slice(0, -1));
  }
  if (w.endsWith("est") && w.length > 5) push(w.slice(0, -3));
  if (w.endsWith("ness") && w.length > 6) {
    const stem = w.slice(0, -4);
    push(stem);
    if (stem.endsWith("i")) push(stem.slice(0, -1) + "y");
  }
  if (w.endsWith("ity") && w.length > 6) {
    const stem = w.slice(0, -3);
    push(stem);
    push(stem + "e");
  }
  if (w.endsWith("ment") && w.length > 6) push(w.slice(0, -4));
  if (w.endsWith("tion") && w.length > 6) {
    push(w.slice(0, -4) + "te");
    push(w.slice(0, -3));
  }
  if (w.endsWith("ation") && w.length > 7) {
    push(w.slice(0, -5) + "e");
    push(w.slice(0, -5));
  }
  return out;
}

function resolvePhrase(key) {
  const entry = HEAVY_PHRASES[key];
  if (!entry) return null;
  if (entry.alias) return { key: entry.alias, data: HEAVY_PHRASES[entry.alias] };
  return { key, data: entry };
}

/**
 * Classifies a single English word.
 * Returns { word, normalized, level (1..4), score (0..100), source, entry?, isPhrase: false }
 */
export function classifyWord(rawWord) {
  const cleaned = String(rawWord || "")
    .replace(/^[^A-Za-z]+|[^A-Za-z]+$/g, "")
    .replace(/'s$/i, "");
  const lower = cleaned.toLowerCase();

  if (!lower || lower.length < 2) {
    return { word: cleaned, normalized: lower, level: 1, score: 0, source: "skip", isPhrase: false };
  }

  // Common contractions (e.g., don't, we've, isn't)
  if (lower.includes("'") && SIMPLE_WORDS.has(lower)) {
    return { word: cleaned, normalized: lower, level: 1, score: 5, source: "simple", isPhrase: false };
  }
  if (/(n't|'re|'ve|'ll|'d|'m)$/.test(lower)) {
    return { word: cleaned, normalized: lower, level: 1, score: 8, source: "simple", isPhrase: false };
  }

  const candidates = getLemmaCandidates(lower);

  // 1. Check Curated Heavy Dictionary FIRST (exact or lemma)
  for (const cand of candidates) {
    if (Object.prototype.hasOwnProperty.call(HEAVY_WORDS, cand)) {
      const entry = HEAVY_WORDS[cand];
      return {
        word: cleaned,
        normalized: cand,
        level: entry.l,
        score: entry.l === 4 ? 86 : 68,
        source: "curated",
        entry: {
          word: cand,
          level: entry.l,
          pos: entry.p,
          category: entry.c,
          meaning: entry.m,
          easy: entry.e,
          hinglish: entry.h,
          example: entry.x,
          phonetic: "",
          origin: "offline"
        },
        isPhrase: false
      };
    }
  }

  // 2. Check exact Simple or Common words first before falling back to lemma stems
  if (SIMPLE_WORDS.has(lower)) {
    return { word: cleaned, normalized: lower, level: 1, score: 15, source: "simple", isPhrase: false };
  }
  if (COMMON_WORDS.has(lower)) {
    return { word: cleaned, normalized: lower, level: 2, score: 40, source: "common", isPhrase: false };
  }

  // 3. Check Simple words (lemma)
  for (const cand of candidates) {
    if (SIMPLE_WORDS.has(cand)) {
      return { word: cleaned, normalized: cand, level: 1, score: 15, source: "simple", isPhrase: false };
    }
  }

  // 4. Check Common / Indian-English-familiar words (lemma)
  for (const cand of candidates) {
    if (COMMON_WORDS.has(cand)) {
      return { word: cleaned, normalized: cand, level: 2, score: 40, source: "common", isPhrase: false };
    }
  }

  // 5. Heuristic morphological complexity score for unknown words
  // Since ~3,000 everyday & Indian-English-familiar words are already filtered out above,
  // unknown words deserve a realistic starting score so tricky podcast terms get looked up!
  const bare = lower.replace(/[-']/g, "");
  const syllables = estimateSyllables(bare);
  let score = 48;

  // Length factor
  if (bare.length >= 12) score += 28;
  else if (bare.length >= 9) score += 20;
  else if (bare.length >= 7) score += 13;
  else if (bare.length >= 5) score += 6;
  else if (bare.length <= 3) score -= 22;
  else if (bare.length === 4) score -= 6;

  // Syllable density
  if (syllables >= 4) score += 16;
  else if (syllables === 3) score += 9;
  else if (syllables === 2) score += 3;

  // Latin/Greek prefix & suffix signals
  if (HEAVY_PREFIXES.some((p) => bare.startsWith(p) && bare.length >= p.length + 3)) {
    score += 10;
  }
  if (HEAVY_SUFFIXES.some((s) => bare.endsWith(s) && bare.length >= s.length + 3)) {
    score += 10;
  }

  // Less-common consonant patterns / letters (x, z, q, ph, ch, gn, pn, ps)
  if (/^(ps|pn|gn|mn|eu|ae|oe|wr|kn)/.test(bare)) score += 14;
  if (/[qxz]/.test(bare) && bare.length >= 5) score += 8;
  if (/ph|rrh|thm|gn|oe|ae|oi|ui/.test(bare) && bare.length >= 5) score += 8;

  // Words that look like compound hyphenated expressions get mild boost
  if (lower.includes("-") && lower.length >= 8) score += 10;

  score = Math.max(0, Math.min(100, score));

  let level = 2;
  if (score >= 76) level = 4;
  else if (score >= 60) level = 3;
  else if (score <= 30) level = 1;

  return {
    word: cleaned,
    normalized: lower,
    level,
    score,
    source: "heuristic",
    isPhrase: false
  };
}

/**
 * Analyzes a spoken caption chunk.
 * Returns:
 *   - cleaned: sanitized text
 *   - tokens: array of word classifications in order (for live color-coded ticker!)
 *   - matches: unique heavy/nearly-heavy words & idioms found in this chunk
 *   - counts: { simple, common, nearly_heavy, heavy }
 */
export function analyzeChunk(rawText) {
  const cleaned = cleanCaptionText(rawText);
  if (!cleaned) {
    return { cleaned: "", tokens: [], matches: [], counts: { 1: 0, 2: 0, 3: 0, 4: 0 } };
  }

  const lowerText = cleaned.toLowerCase();
  const phraseMatches = [];
  const usedRanges = [];

  for (const key of PHRASE_KEYS) {
    const idx = lowerText.indexOf(key);
    if (idx === -1) continue;
    // Word boundary check so we don't match substrings inside unrelated words
    const before = idx === 0 ? " " : lowerText[idx - 1];
    const after = idx + key.length >= lowerText.length ? " " : lowerText[idx + key.length];
    if (/[a-z]/.test(before) || /[a-z]/.test(after)) continue;

    // Avoid overlapping with a longer phrase already matched
    const start = idx;
    const end = idx + key.length;
    if (usedRanges.some(([s, e]) => !(end <= s || start >= e))) continue;

    const resolved = resolvePhrase(key);
    if (!resolved) continue;
    usedRanges.push([start, end]);
    phraseMatches.push({
      word: resolved.key,
      normalized: resolved.key,
      level: resolved.data.l,
      score: resolved.data.l === 4 ? 88 : 70,
      source: "curated-phrase",
      isPhrase: true,
      entry: {
        word: resolved.key,
        level: resolved.data.l,
        pos: resolved.data.p,
        category: resolved.data.c,
        meaning: resolved.data.m,
        easy: resolved.data.e,
        hinglish: resolved.data.h,
        example: resolved.data.x,
        phonetic: "",
        origin: "offline"
      }
    });
  }

  const tokens = [];
  const counts = { 1: 0, 2: 0, 3: 0, 4: 0 };
  const wordMatches = [];
  const seenInChunk = new Set();

  let m;
  WORD_RE.lastIndex = 0;
  while ((m = WORD_RE.exec(cleaned)) !== null) {
    const raw = m[0];
    const start = m.index;
    const isProperGuess =
      start > 1 &&
      raw[0] === raw[0].toUpperCase() &&
      raw.slice(1) === raw.slice(1).toLowerCase() &&
      raw.length <= 12;

    const info = classifyWord(raw);
    // Avoid flagging unknown mid-sentence capitalized names (e.g., "Sundar", "Kejriwal", "Raghavan")
    // unless they are in our curated dictionary.
    if (isProperGuess && info.source === "heuristic" && info.level >= 3) {
      info.level = 2;
      info.score = 42;
      info.source = "proper-noun-skip";
    }

    tokens.push(info);
    counts[info.level] = (counts[info.level] || 0) + 1;

    // Skip single-word duplicate alerts for words already covered by a matched idiom/phrase
    const tokenEnd = start + raw.length;
    const insidePhrase = usedRanges.some(([s, e]) => start >= s && tokenEnd <= e);
    if (!insidePhrase && !seenInChunk.has(info.normalized)) {
      if (info.level >= 3 || (info.source === "heuristic" && info.score >= 48)) {
        seenInChunk.add(info.normalized);
        wordMatches.push(info);
      }
    }
  }

  return {
    cleaned,
    tokens,
    matches: [...phraseMatches, ...wordMatches],
    counts
  };
}
