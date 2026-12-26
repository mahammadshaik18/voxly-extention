// Woxly Shared Vocabulary Lookup Engine
// Works directly inside the Side Panel (no sleeping MV3 service worker risk!) AND inside the Service Worker.
// Pipeline:
//   1. Offline Curated Dictionary (instant, Indian-English-friendly + Hinglish)
//   2. Persistent Local Cache (chrome.storage.local)
//   3. Optional Gemini AI context meaning (if user enabled & added key)
//   4. Free Dictionary API (with lemma fallback + timeout)
//   5. Wiktionary REST API (with lemma fallback + timeout)
//   6. Datamuse API (ultra-fast fallback with definitions)

import { classifyWord, getLemmaCandidates } from "./classifier.js";

const CACHE_KEY = "woxly_dict_cache_v2";
const MAX_CACHE_ENTRIES = 800;
const FETCH_TIMEOUT_MS = 5500;

let memoryCache = null;

async function fetchWithTimeout(url, options = {}, timeoutMs = FETCH_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function loadCache() {
  if (memoryCache) return memoryCache;
  try {
    if (typeof chrome !== "undefined" && chrome.storage?.local) {
      const res = await chrome.storage.local.get(CACHE_KEY);
      memoryCache = res[CACHE_KEY] && typeof res[CACHE_KEY] === "object" ? res[CACHE_KEY] : {};
    } else {
      memoryCache = {};
    }
  } catch (_) {
    memoryCache = {};
  }
  return memoryCache;
}

async function saveCacheEntry(key, value) {
  const cache = await loadCache();
  cache[key] = value;
  const keys = Object.keys(cache);
  if (keys.length > MAX_CACHE_ENTRIES) {
    const excess = keys.length - MAX_CACHE_ENTRIES;
    for (let i = 0; i < excess; i++) delete cache[keys[i]];
  }
  try {
    if (typeof chrome !== "undefined" && chrome.storage?.local) {
      await chrome.storage.local.set({ [CACHE_KEY]: cache });
    }
  } catch (_) {}
}

export function shortenDefinition(def, maxLen = 155) {
  const clean = String(def || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\(\s*\)/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (clean.length <= maxLen) return clean;
  return clean.slice(0, maxLen - 1).replace(/\s+\S*$/, "") + "…";
}

function getCandidateList(word) {
  const clean = String(word || "").toLowerCase().trim();
  if (!clean) return [];
  if (clean.includes(" ")) return [clean];
  return getLemmaCandidates(clean).slice(0, 4);
}

async function fetchFreeDictionary(word) {
  for (const cand of getCandidateList(word)) {
    try {
      const url = `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(cand)}`;
      const res = await fetchWithTimeout(url);
      if (!res.ok) continue;
      const data = await res.json();
      if (!Array.isArray(data) || !data[0]) continue;
      const entry = data[0];
      const phonetic =
        entry.phonetic || (entry.phonetics || []).find((p) => p?.text)?.text || "";
      const meaningObj = (entry.meanings || []).find((m) => m?.definitions?.[0]?.definition);
      const defObj = meaningObj?.definitions?.[0];
      if (!defObj?.definition) continue;

      return {
        word: entry.word || cand,
        pos: meaningObj.partOfSpeech || "",
        category: "Dictionary",
        meaning: shortenDefinition(defObj.definition),
        easy: "",
        hinglish: "",
        example: defObj.example ? shortenDefinition(defObj.example, 125) : "",
        phonetic,
        origin: "dictionaryapi"
      };
    } catch (_) {
      // Try next lemma or next provider
    }
  }
  return null;
}

async function fetchWiktionary(word) {
  for (const cand of getCandidateList(word)) {
    try {
      const url = `https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(cand)}`;
      const res = await fetchWithTimeout(url, { headers: { Accept: "application/json" } });
      if (!res.ok) continue;
      const data = await res.json();
      const enList = data?.en;
      if (!Array.isArray(enList)) continue;
      for (const block of enList) {
        const defs = block?.definitions || [];
        for (const d of defs) {
          const plain = shortenDefinition(d?.definition || "");
          if (plain && plain.length >= 6) {
            return {
              word: cand,
              pos: (block.partOfSpeech || "").toLowerCase(),
              category: "Wiktionary",
              meaning: plain,
              easy: "",
              hinglish: "",
              example: "",
              phonetic: "",
              origin: "wiktionary"
            };
          }
        }
      }
    } catch (_) {
      // Try next lemma or next provider
    }
  }
  return null;
}

async function fetchDatamuse(word) {
  const clean = String(word || "").toLowerCase().trim();
  if (!clean || clean.includes(" ")) return null;
  try {
    const url = `https://api.datamuse.com/words?sp=${encodeURIComponent(clean)}&md=dp&max=1`;
    const res = await fetchWithTimeout(url);
    if (!res.ok) return null;
    const data = await res.json();
    const item = Array.isArray(data) ? data[0] : null;
    if (!item || !Array.isArray(item.defs) || item.defs.length === 0) return null;
    const rawDef = String(item.defs[0]);
    const tabIdx = rawDef.indexOf("\t");
    const pos = tabIdx >= 0 ? rawDef.slice(0, tabIdx).trim() : "";
    const defText = tabIdx >= 0 ? rawDef.slice(tabIdx + 1).trim() : rawDef.trim();
    if (!defText) return null;

    const posMap = { n: "noun", v: "verb", adj: "adj", adv: "adv", u: "" };
    return {
      word: item.word || clean,
      pos: posMap[pos] || pos,
      category: "Dictionary",
      meaning: shortenDefinition(defText),
      easy: "",
      hinglish: "",
      example: "",
      phonetic: "",
      origin: "datamuse"
    };
  } catch (_) {
    return null;
  }
}

async function fetchGeminiMeaning(word, context, apiKey) {
  if (!apiKey) return null;
  const prompt = `Explain the English term "${word}" for an Indian listener watching a YouTube video or podcast.
Context sentence: "${context || ""}"
Respond strictly in JSON with keys:
"pos" (short noun/verb/adj/idiom),
"meaning" (1 clear plain-English sentence, max 18 words),
"easy" (1 friendly everyday analogy or simpler phrasing, max 18 words),
"hinglish" (very short Romanized Hindi meaning hint, max 8 words),
"level" (3 for nearly heavy or 4 for heavy).`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetchWithTimeout(
    url,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.2 }
      })
    },
    8000
  );
  if (!res.ok) return null;
  const json = await res.json();
  const text = json?.candidates?.[0]?.content?.parts?.[0]?.text || "";
  if (!text) return null;
  const parsed = JSON.parse(text);
  if (!parsed.meaning) return null;
  return {
    word,
    pos: parsed.pos || "",
    category: "AI Context",
    meaning: shortenDefinition(parsed.meaning, 150),
    easy: parsed.easy ? shortenDefinition(parsed.easy, 150) : "",
    hinglish: parsed.hinglish ? String(parsed.hinglish).slice(0, 80) : "",
    example: "",
    phonetic: "",
    level: parsed.level === 4 ? 4 : 3,
    origin: "gemini"
  };
}

/**
 * Looks up a word or idiom directly using offline dictionary -> cache -> AI -> Free Dictionary -> Wiktionary -> Datamuse.
 */
export async function lookupWordEntry({ word, context = "", baseEntry = null, aiEnabled = false, geminiKey = "" }) {
  const key = String(word || "").toLowerCase().trim();
  if (!key) return null;

  // 1. Offline curated entry (instant, rich Indian-English-friendly phrasing)
  if (baseEntry && baseEntry.meaning) {
    if (aiEnabled && geminiKey && context) {
      try {
        const aiRes = await fetchGeminiMeaning(key, context, geminiKey);
        if (aiRes) return { ...baseEntry, ...aiRes, level: baseEntry.level || aiRes.level };
      } catch (_) {}
    }
    return baseEntry;
  }

  // Re-check offline classifier directly (covers manual lookups!)
  const localClass = classifyWord(key);
  if (localClass?.entry?.meaning) {
    return localClass.entry;
  }

  // 2. Local persistent cache
  const cache = await loadCache();
  if (cache[key] && cache[key].meaning) {
    return { ...cache[key], level: cache[key].level || localClass.level || 3 };
  }

  // 3. Optional Gemini AI context meaning
  if (aiEnabled && geminiKey) {
    try {
      const aiRes = await fetchGeminiMeaning(key, context, geminiKey);
      if (aiRes) {
        await saveCacheEntry(key, aiRes);
        return aiRes;
      }
    } catch (_) {}
  }

  // 4. Free Dictionary API (no API key needed)
  const dictRes = await fetchFreeDictionary(key);
  if (dictRes) {
    const full = { ...dictRes, level: localClass.level || 2 };
    await saveCacheEntry(key, full);
    return full;
  }

  // 5. Wiktionary REST API fallback
  const wikiRes = await fetchWiktionary(key);
  if (wikiRes) {
    const full = { ...wikiRes, level: localClass.level || 2 };
    await saveCacheEntry(key, full);
    return full;
  }

  // 6. Datamuse API fallback (super fast, handles many words other APIs miss)
  const dmRes = await fetchDatamuse(key);
  if (dmRes) {
    const full = { ...dmRes, level: localClass.level || 2 };
    await saveCacheEntry(key, full);
    return full;
  }

  return null;
}
