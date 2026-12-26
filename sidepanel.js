// Woxly Side Panel Controller
import { analyzeChunk, classifyWord } from "../engine/classifier.js";
import { lookupWordEntry } from "../engine/lookup.js";

const STORAGE_KEYS = {
  settings: "woxly_settings_v1",
  saved: "woxly_saved_v1",
  known: "woxly_known_v1"
};

const DEFAULT_SETTINGS = {
  theme: "dark",
  mode: "captions", // "captions" | "mic" | "tab_audio"
  threshold: 3, // 3 = Nearly Heavy+, 4 = Heavy Only
  showHinglish: true,
  videoToast: false,
  dedupe: true,
  speechRate: 0.9,
  geminiKey: "",
  aiContext: false,
  openAiKey: "",
  tabProvider: "gemini"
};

const DEMO_LINES = [
  {
    ts: 12,
    text: "Welcome back to the podcast. Today we are talking about why building simple daily habits can feel so daunting at first."
  },
  {
    ts: 26,
    text: "Most creators fall into confirmation bias, because algorithms quietly trap us inside an echo chamber of similar opinions."
  },
  {
    ts: 41,
    text: "Actually, growth is a double-edged sword. Overnight fame looks awesome, yet it is often ephemeral and deeply volatile."
  },
  {
    ts: 58,
    text: "Great founders stay pragmatic and resilient. They try to mitigate risk early rather than throwing money at a sunk cost fallacy."
  },
  {
    ts: 74,
    text: "When you look with nuance at this paradox, one quintessential truth stands out: leverage empathy to cut through empty rhetoric."
  },
  {
    ts: 91,
    text: "Here is the caveat: avoid being dogmatic. Stay cognizant of changing trends and don't exacerbate burnout in pursuit of ubiquity."
  }
];

const state = {
  settings: { ...DEFAULT_SETTINGS },
  saved: [], // array of card objects
  known: new Set(),
  listening: false,
  activeTabId: null,
  activeTabUrl: "",
  activeTitle: "",
  seenSession: new Set(),
  feed: [], // [{ ...card, id }]
  feedFilter: "all",
  currentCard: null,
  stats: { 1: 0, 2: 0, 3: 0, 4: 0 },
  recognition: null,
  demoTimer: null,
  demoIdx: 0
};

// DOM references
const $ = (id) => document.getElementById(id);

const els = {
  html: document.documentElement,
  statusDot: $("statusDot"),
  statusText: $("statusText"),
  themeBtn: $("themeBtn"),
  settingsBtn: $("settingsBtn"),
  listenBtn: $("listenBtn"),
  listenIcon: $("listenIcon"),
  listenLabel: $("listenLabel"),
  demoBtn: $("demoBtn"),
  tryDemoEmptyBtn: $("tryDemoEmptyBtn"),
  sourceLabel: $("sourceLabel"),
  noticeBanner: $("noticeBanner"),
  tickerWords: $("tickerWords"),
  emptyHero: $("emptyHero"),
  heroCard: $("heroCard"),
  heroLevelBadge: $("heroLevelBadge"),
  heroCatBadge: $("heroCatBadge"),
  heroOrigin: $("heroOrigin"),
  heroSpeakBtn: $("heroSpeakBtn"),
  heroSaveBtn: $("heroSaveBtn"),
  heroKnowBtn: $("heroKnowBtn"),
  heroWord: $("heroWord"),
  heroPos: $("heroPos"),
  heroPhonetic: $("heroPhonetic"),
  heroMeaning: $("heroMeaning"),
  heroEasyBox: $("heroEasyBox"),
  heroEasy: $("heroEasy"),
  heroHinglishBox: $("heroHinglishBox"),
  heroHinglish: $("heroHinglish"),
  heroContextBox: $("heroContextBox"),
  heroContext: $("heroContext"),
  heroJumpBtn: $("heroJumpBtn"),
  feedCount: $("feedCount"),
  savedCount: $("savedCount"),
  feedList: $("feedList"),
  savedList: $("savedList"),
  clearFeedBtn: $("clearFeedBtn"),
  exportSavedBtn: $("exportSavedBtn"),
  clearSavedBtn: $("clearSavedBtn"),
  barSimple: $("barSimple"),
  barCommon: $("barCommon"),
  barNearly: $("barNearly"),
  barHeavy: $("barHeavy"),
  statSimple: $("statSimple"),
  statCommon: $("statCommon"),
  statNearly: $("statNearly"),
  statHeavy: $("statHeavy"),
  statTotal: $("statTotal"),
  statKnown: $("statKnown"),
  lookupForm: $("lookupForm"),
  lookupInput: $("lookupInput"),
  settingsBackdrop: $("settingsBackdrop"),
  closeSettingsBtn: $("closeSettingsBtn"),
  optHinglish: $("optHinglish"),
  optToast: $("optToast"),
  optDedupe: $("optDedupe"),
  optSpeechRate: $("optSpeechRate"),
  optGeminiKey: $("optGeminiKey"),
  optAiContext: $("optAiContext"),
  optOpenAiKey: $("optOpenAiKey"),
  optTabProvider: $("optTabProvider"),
  resetKnownBtn: $("resetKnownBtn"),
  knownCountBtn: $("knownCountBtn")
};

// ---- Helpers ----
function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatTime(sec) {
  if (!Number.isFinite(sec) || sec <= 0) return "";
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function highlightWordInText(text, word) {
  if (!text) return "";
  const safeText = escapeHtml(text);
  const safeWord = escapeHtml(word).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!safeWord) return safeText;
  const re = new RegExp(`\\b(${safeWord}[a-z']*)\\b`, "i");
  return safeText.replace(re, "<mark>$1</mark>");
}

function showNotice(message, isError = false, autoHideMs = 0) {
  if (!message) {
    els.noticeBanner.classList.add("hidden");
    return;
  }
  els.noticeBanner.textContent = message;
  els.noticeBanner.classList.toggle("error", isError);
  els.noticeBanner.classList.remove("hidden");
  if (autoHideMs > 0) {
    setTimeout(() => {
      if (els.noticeBanner.textContent === message) {
        els.noticeBanner.classList.add("hidden");
      }
    }, autoHideMs);
  }
}

function setStatus(text, kind = "idle") {
  els.statusText.textContent = text;
  els.statusDot.className = "status-dot";
  if (kind === "live") els.statusDot.classList.add("live");
  else if (kind === "error") els.statusDot.classList.add("error");
}

// ---- Storage ----
async function loadPersisted() {
  try {
    const res = await chrome.storage.local.get([
      STORAGE_KEYS.settings,
      STORAGE_KEYS.saved,
      STORAGE_KEYS.known
    ]);
    if (res[STORAGE_KEYS.settings]) {
      state.settings = { ...DEFAULT_SETTINGS, ...res[STORAGE_KEYS.settings] };
    }
    if (Array.isArray(res[STORAGE_KEYS.saved])) {
      state.saved = res[STORAGE_KEYS.saved];
    }
    if (Array.isArray(res[STORAGE_KEYS.known])) {
      state.known = new Set(res[STORAGE_KEYS.known]);
    }
  } catch (_) {}
}

function saveSettings() {
  chrome.storage.local.set({ [STORAGE_KEYS.settings]: state.settings }).catch(() => {});
}

function saveWordbook() {
  chrome.storage.local.set({ [STORAGE_KEYS.saved]: state.saved }).catch(() => {});
}

function saveKnown() {
  chrome.storage.local.set({ [STORAGE_KEYS.known]: Array.from(state.known) }).catch(() => {});
  updateStatsUI();
}

function applyTheme() {
  els.html.setAttribute("data-theme", state.settings.theme);
}

function syncSettingsUI() {
  applyTheme();
  document.querySelectorAll(".mode-pill").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.mode === state.settings.mode);
  });
  document.querySelectorAll("#sensitivityGroup .seg-btn").forEach((btn) => {
    btn.classList.toggle("active", Number(btn.dataset.threshold) === state.settings.threshold);
  });
  els.optHinglish.checked = state.settings.showHinglish;
  els.optToast.checked = state.settings.videoToast;
  els.optDedupe.checked = state.settings.dedupe;
  els.optSpeechRate.value = String(state.settings.speechRate);
  els.optGeminiKey.value = state.settings.geminiKey || "";
  els.optAiContext.checked = Boolean(state.settings.aiContext);
  els.optOpenAiKey.value = state.settings.openAiKey || "";
  els.optTabProvider.value = state.settings.tabProvider || "gemini";
  els.knownCountBtn.textContent = String(state.known.size);
}

// ---- Tab Helpers ----
async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab || null;
}

function isRestrictedUrl(url = "") {
  return (
    !url ||
    url.startsWith("chrome://") ||
    url.startsWith("chrome-extension://") ||
    url.startsWith("edge://") ||
    url.startsWith("about:") ||
    url.startsWith("https://chromewebstore.google.com")
  );
}

async function ensureContentScript(tabId) {
  return new Promise((resolve) => {
    chrome.tabs.sendMessage(tabId, { type: "PING_LISTENER" }, (res) => {
      if (!chrome.runtime.lastError && res?.ok) {
        return resolve({ ok: true, ping: res });
      }
      chrome.runtime.sendMessage({ type: "ENSURE_CONTENT_SCRIPT", tabId }, (inj) => {
        if (chrome.runtime.lastError || !inj?.ok) {
          return resolve({ ok: false, error: inj?.error || "Could not attach to this tab." });
        }
        setTimeout(() => resolve({ ok: true }), 120);
      });
    });
  });
}

// ---- UI Rendering ----
function updateListenButton() {
  els.listenBtn.classList.toggle("active", state.listening);
  els.listenLabel.textContent = state.listening ? "Pause Listening" : "Start Listening";
  els.listenIcon.innerHTML = state.listening
    ? `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"></rect><rect x="14" y="5" width="4" height="14" rx="1"></rect></svg>`
    : `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M8 5.14v14l11-7-11-7z"></path></svg>`;
}

function renderTicker(tokens) {
  if (!tokens || tokens.length === 0) return;
  const frag = document.createDocumentFragment();
  for (const tok of tokens) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `tok l${tok.level}`;
    btn.textContent = tok.word;
    btn.title =
      tok.level === 4
        ? "Heavy word — click to view meaning"
        : tok.level === 3
          ? "Nearly heavy — click to view meaning"
          : tok.level === 2
            ? "Common word — click to look up"
            : "Simple word — click to look up";
    btn.addEventListener("click", () => {
      lookupAndShow(tok.normalized || tok.word, {
        context: els.tickerWords.dataset.raw || "",
        baseEntry: tok.entry || null,
        level: tok.level,
        isPhrase: Boolean(tok.isPhrase),
        timestamp: 0,
        forceShow: true
      });
    });
    frag.appendChild(btn);
  }
  els.tickerWords.innerHTML = "";
  els.tickerWords.appendChild(frag);
  els.tickerWords.scrollTop = els.tickerWords.scrollHeight;
}

function isSaved(word) {
  const key = String(word || "").toLowerCase();
  return state.saved.some((item) => item.word.toLowerCase() === key);
}

function renderHero(card) {
  state.currentCard = card;
  els.emptyHero.classList.add("hidden");
  els.heroCard.classList.remove("hidden", "level-3", "level-4");
  if (card.level === 4) els.heroCard.classList.add("level-4");
  else if (card.level === 3) els.heroCard.classList.add("level-3");

  // Re-trigger subtle pop-in animation on new word
  els.heroCard.style.animation = "none";
  void els.heroCard.offsetWidth;
  els.heroCard.style.animation = "";

  const levelClass = `l${Math.max(1, Math.min(4, card.level || 3))}`;
  const levelLabel = card.isPhrase
    ? card.level === 4
      ? "Heavy Idiom"
      : "Idiom / Concept"
    : card.level === 4
      ? "Heavy"
      : card.level === 3
        ? "Nearly Heavy"
        : card.level === 2
          ? "Common"
          : "Simple";

  els.heroLevelBadge.textContent = levelLabel;
  els.heroLevelBadge.className = `level-badge ${levelClass}`;
  els.heroCatBadge.textContent = card.category || "Vocabulary";

  const originMap = {
    offline: "Woxly Core",
    dictionaryapi: "Dictionary",
    wiktionary: "Wiktionary",
    datamuse: "Dictionary",
    gemini: "Gemini AI"
  };
  els.heroOrigin.textContent = originMap[card.origin] || "Live";

  els.heroWord.textContent = card.word;
  els.heroPos.textContent = card.pos || "";
  els.heroPhonetic.textContent = card.phonetic || "";
  els.heroMeaning.textContent = card.meaning || "Meaning not found.";

  if (card.easy) {
    els.heroEasy.textContent = card.easy;
    els.heroEasyBox.classList.remove("hidden");
  } else {
    els.heroEasyBox.classList.add("hidden");
  }

  if (state.settings.showHinglish && card.hinglish) {
    els.heroHinglish.textContent = card.hinglish;
    els.heroHinglishBox.classList.remove("hidden");
  } else {
    els.heroHinglishBox.classList.add("hidden");
  }

  const contextStr = card.context || card.example || "";
  if (contextStr) {
    els.heroContext.innerHTML = highlightWordInText(contextStr, card.word);
    els.heroContextBox.classList.remove("hidden");
    const tsLabel = formatTime(card.timestamp);
    if (tsLabel && state.activeTabId) {
      els.heroJumpBtn.textContent = `↺ ${tsLabel}`;
      els.heroJumpBtn.classList.remove("hidden");
      els.heroJumpBtn.dataset.ts = String(card.timestamp);
    } else {
      els.heroJumpBtn.classList.add("hidden");
    }
  } else {
    els.heroContextBox.classList.add("hidden");
  }

  els.heroSaveBtn.classList.toggle("saved", isSaved(card.word));
}

function renderFeed() {
  els.feedCount.textContent = String(state.feed.length);
  const filtered = state.feed.filter((item) => {
    if (state.feedFilter === "all") return true;
    if (state.feedFilter === "phrase") return Boolean(item.isPhrase);
    return item.level === Number(state.feedFilter);
  });

  if (filtered.length === 0) {
    els.feedList.innerHTML = `<div class="list-empty">${
      state.feed.length === 0
        ? "No heavy words caught yet in this session."
        : "No words match this filter."
    }</div>`;
    return;
  }

  els.feedList.innerHTML = "";
  for (const item of filtered) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "feed-item";
    const badgeLabel = item.isPhrase
      ? "Idiom"
      : item.level === 4
        ? "Heavy"
        : item.level === 3
          ? "Near"
          : "Common";
    btn.innerHTML = `
      <div class="feed-item-top">
        <span class="feed-word">${escapeHtml(item.word)}</span>
        <span class="feed-pill l${item.level || 3}">${badgeLabel}</span>
      </div>
      <div class="feed-meaning">${escapeHtml(item.easy || item.meaning || "")}</div>
    `;
    btn.addEventListener("click", () => renderHero(item));
    els.feedList.appendChild(btn);
  }
}

function renderSaved() {
  els.savedCount.textContent = String(state.saved.length);
  if (state.saved.length === 0) {
    els.savedList.innerHTML = `<div class="list-empty">Click the star icon on any word card to save it here.</div>`;
    return;
  }

  els.savedList.innerHTML = "";
  for (const item of state.saved) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "feed-item";
    btn.innerHTML = `
      <div class="feed-item-top">
        <span class="feed-word">${escapeHtml(item.word)}</span>
        <span class="feed-pill l${item.level || 3}">${item.level === 4 ? "Heavy" : "Near"}</span>
      </div>
      <div class="feed-meaning">${escapeHtml(item.easy || item.meaning || "")}</div>
    `;
    btn.addEventListener("click", () => renderHero(item));
    els.savedList.appendChild(btn);
  }
}

function updateStatsUI() {
  const s1 = state.stats[1] || 0;
  const s2 = state.stats[2] || 0;
  const s3 = state.stats[3] || 0;
  const s4 = state.stats[4] || 0;
  const total = s1 + s2 + s3 + s4;

  els.statSimple.textContent = String(s1);
  els.statCommon.textContent = String(s2);
  els.statNearly.textContent = String(s3);
  els.statHeavy.textContent = String(s4);
  els.statTotal.textContent = String(total);
  els.statKnown.textContent = String(state.known.size);
  els.knownCountBtn.textContent = String(state.known.size);

  if (total > 0) {
    els.barSimple.style.width = `${(s1 / total) * 100}%`;
    els.barCommon.style.width = `${(s2 / total) * 100}%`;
    els.barNearly.style.width = `${(s3 / total) * 100}%`;
    els.barHeavy.style.width = `${(s4 / total) * 100}%`;
  } else {
    els.barSimple.style.width = "0%";
    els.barCommon.style.width = "0%";
    els.barNearly.style.width = "0%";
    els.barHeavy.style.width = "0%";
  }
}

// ---- Word Lookup & Processing Pipeline ----
const inFlightLookups = new Set();

async function lookupAndShow(word, opts = {}) {
  const key = String(word || "").toLowerCase().trim();
  if (!key) return;

  const {
    context = "",
    baseEntry = null,
    level = 3,
    isPhrase = false,
    timestamp = 0,
    forceShow = false
  } = opts;

  if (!forceShow && state.known.has(key)) return;
  if (!forceShow && state.settings.dedupe && state.seenSession.has(key)) return;
  if (inFlightLookups.has(key)) return;

  inFlightLookups.add(key);
  const prevStatus = els.statusText.textContent;
  const needsRemote = !baseEntry?.meaning;
  if (needsRemote) {
    setStatus(`Looking up "${key}"…`, "live");
  }

  let response = null;
  try {
    // Lookup directly inside the Side Panel so we never lose meanings to a sleeping service worker!
    response = await lookupWordEntry({
      word: key,
      context,
      baseEntry,
      aiEnabled: Boolean(state.settings.aiContext && state.settings.geminiKey),
      geminiKey: state.settings.geminiKey
    });
  } catch (_) {
    response = null;
  } finally {
    inFlightLookups.delete(key);
    if (needsRemote && state.listening) {
      setStatus(
        state.settings.mode === "mic"
          ? "Mic listening live"
          : state.settings.mode === "tab_audio"
            ? "Tab Audio AI live"
            : "Listening live",
        "live"
      );
    } else if (needsRemote && prevStatus) {
      setStatus(prevStatus, state.demoTimer ? "live" : "idle");
    }
  }

  if (!response) {
    if (forceShow) {
      showNotice(`Couldn't find a definition for "${key}". Check your internet connection and try again.`, false, 4000);
    }
    return;
  }

  // Only mark as seen AFTER a real meaning was resolved so transient network errors can retry
  if (!forceShow) state.seenSession.add(key);

  const card = {
    ...response,
    word: response.word || key,
    level: response.level || level || 3,
    isPhrase: isPhrase || response.pos === "idiom" || response.pos === "concept",
    context: context || "",
    timestamp: Number.isFinite(timestamp) ? timestamp : 0,
    capturedAt: Date.now()
  };

  // Only push automatic pop-ups that meet user's threshold
  if (!forceShow && card.level < state.settings.threshold) return;

  renderHero(card);

  // Add to top of session feed (deduplicate existing entry by word)
  const existingIdx = state.feed.findIndex((f) => f.word.toLowerCase() === card.word.toLowerCase());
  if (existingIdx !== -1) state.feed.splice(existingIdx, 1);
  state.feed.unshift(card);
  if (state.feed.length > 120) state.feed.pop();
  renderFeed();

  // Optional subtle video mini-toast
  if (state.settings.videoToast && state.activeTabId && !forceShow) {
    chrome.runtime.sendMessage({
      type: "SHOW_VIDEO_TOAST",
      tabId: state.activeTabId,
      card
    });
  }
}

function handleCaptionChunk(payload) {
  if (!payload?.text) return;
  if (payload.title) {
    state.activeTitle = payload.title;
    els.sourceLabel.textContent = `${payload.source || "Live"} · ${payload.title}`;
  } else if (payload.source) {
    els.sourceLabel.textContent = payload.source;
  }

  const result = analyzeChunk(payload.text);
  if (!result.cleaned) return;

  els.tickerWords.dataset.raw = result.cleaned;
  renderTicker(result.tokens);

  // Accumulate session word stats
  for (const lvl of [1, 2, 3, 4]) {
    state.stats[lvl] = (state.stats[lvl] || 0) + (result.counts[lvl] || 0);
  }
  updateStatsUI();

  // Filter matches above threshold & skip muted/already-seen words
  const eligible = result.matches
    .filter((m) => (state.settings.threshold === 2 ? m.source === "heuristic" || m.level >= 2 : m.level >= state.settings.threshold))
    .filter((m) => !state.known.has(m.normalized))
    .filter((m) => !(state.settings.dedupe && state.seenSession.has(m.normalized)));

  if (eligible.length === 0) return;

  // Prefer Heavy (4) & curated idioms first, limit 3 per chunk so pop-ups feel calm & readable
  eligible.sort((a, b) => {
    if (b.level !== a.level) return b.level - a.level;
    if (Boolean(b.isPhrase) !== Boolean(a.isPhrase)) return b.isPhrase ? 1 : -1;
    return (b.source?.startsWith("curated") ? 1 : 0) - (a.source?.startsWith("curated") ? 1 : 0);
  });

  const batch = eligible.slice(0, 3);
  batch.forEach((item, idx) => {
    const run = () => {
      lookupAndShow(item.normalized, {
        context: result.cleaned,
        baseEntry: item.entry || null,
        level: item.level,
        isPhrase: Boolean(item.isPhrase),
        timestamp: payload.timestamp || 0
      });
    };
    if (idx === 0) run();
    else setTimeout(run, idx * 450);
  });
}

// ---- Listening Modes ----
async function startCaptionsMode() {
  const tab = await getActiveTab();
  if (!tab || isRestrictedUrl(tab.url)) {
    showNotice("Open a YouTube video or podcast website first, then click Start Listening.", true);
    return false;
  }

  state.activeTabId = tab.id;
  state.activeTabUrl = tab.url;
  const attached = await ensureContentScript(tab.id);
  if (!attached.ok) {
    showNotice(attached.error || "Could not connect to this page. Refresh the tab and retry.", true);
    return false;
  }

  return new Promise((resolve) => {
    chrome.tabs.sendMessage(
      tab.id,
      { type: "START_LISTENING", toastEnabled: state.settings.videoToast },
      (res) => {
        if (chrome.runtime.lastError || !res?.ok) {
          showNotice("Please refresh the YouTube/podcast tab once and click Start Listening again.", true);
          return resolve(false);
        }
        els.sourceLabel.textContent = res.source || "Listening to page captions";
        if (!res.hasMedia) {
          showNotice("No video/audio player detected on this tab yet — Woxly is standing by.", false, 4500);
        } else {
          showNotice("");
        }
        resolve(true);
      }
    );
  });
}

function stopCaptionsMode() {
  if (state.activeTabId) {
    chrome.tabs.sendMessage(state.activeTabId, { type: "STOP_LISTENING" }, () => {
      void chrome.runtime.lastError;
    });
  }
}

function startMicMode() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    showNotice("Live Mic speech recognition isn't available in this browser build.", true);
    return false;
  }
  stopMicMode();

  try {
    const rec = new SpeechRecognition();
    rec.lang = "en-IN";
    rec.continuous = true;
    rec.interimResults = true;
    let lastFinalChunk = "";

    rec.onstart = () => {
      showNotice("Live Mic active — play the podcast on your speakers and Woxly will listen.", false, 4500);
      els.sourceLabel.textContent = "Live Microphone (Web Speech)";
    };

    rec.onresult = (event) => {
      let interim = "";
      let finalStr = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0].transcript;
        if (event.results[i].isFinal) finalStr += transcript + " ";
        else interim += transcript;
      }

      if (interim.trim()) {
        const preview = analyzeChunk(interim.trim());
        renderTicker(preview.tokens);
      }

      const cleaned = finalStr.trim();
      if (cleaned && cleaned !== lastFinalChunk) {
        lastFinalChunk = cleaned;
        handleCaptionChunk({
          text: cleaned,
          timestamp: 0,
          source: "Live Mic",
          title: ""
        });
      }
    };

    rec.onerror = (ev) => {
      if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
        showNotice("Microphone access was blocked. Allow microphone permission in Chrome site settings to use Live Mic mode.", true);
        stopAllListening();
      } else if (ev.error !== "no-speech" && ev.error !== "aborted") {
        showNotice(`Mic error: ${ev.error}`, true, 4000);
      }
    };

    rec.onend = () => {
      if (state.listening && state.settings.mode === "mic") {
        try {
          rec.start();
        } catch (_) {}
      }
    };

    rec.start();
    state.recognition = rec;
    return true;
  } catch (err) {
    showNotice(`Could not start microphone: ${err?.message || err}`, true);
    return false;
  }
}

function stopMicMode() {
  if (state.recognition) {
    const r = state.recognition;
    state.recognition = null;
    try {
      r.onend = null;
      r.stop();
    } catch (_) {}
  }
}

async function startTabAudioMode() {
  const provider = state.settings.tabProvider || "gemini";
  const apiKey = provider === "openai" ? state.settings.openAiKey : state.settings.geminiKey;
  if (!apiKey) {
    showNotice(
      `To use Tab Audio AI (works with headphones & zero captions), open Settings and paste a ${
        provider === "openai" ? "OpenAI" : "Gemini"
      } API key.`,
      true
    );
    els.settingsBackdrop.classList.remove("hidden");
    return false;
  }

  const tab = await getActiveTab();
  if (!tab || isRestrictedUrl(tab.url)) {
    showNotice("Switch to the podcast or video tab you want Woxly to listen to.", true);
    return false;
  }

  state.activeTabId = tab.id;
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(
      {
        type: "START_TAB_AUDIO_CAPTURE",
        payload: { tabId: tab.id, provider, apiKey }
      },
      (res) => {
        if (chrome.runtime.lastError || !res?.ok) {
          showNotice(res?.error || chrome.runtime.lastError?.message || "Tab Audio failed to start.", true);
          return resolve(false);
        }
        els.sourceLabel.textContent = `Tab Audio AI (${provider === "openai" ? "Whisper" : "Gemini"})`;
        showNotice("Listening directly to tab audio (updates every ~6 seconds).", false, 4500);
        resolve(true);
      }
    );
  });
}

function stopTabAudioMode() {
  chrome.runtime.sendMessage({ type: "STOP_TAB_AUDIO_CAPTURE" }, () => {
    void chrome.runtime.lastError;
  });
}

async function startListening() {
  stopDemo();
  const mode = state.settings.mode;
  let ok = false;

  if (mode === "captions") ok = await startCaptionsMode();
  else if (mode === "mic") ok = startMicMode();
  else if (mode === "tab_audio") ok = await startTabAudioMode();

  if (ok) {
    state.listening = true;
    setStatus(
      mode === "mic" ? "Mic listening live" : mode === "tab_audio" ? "Tab Audio AI live" : "Listening live",
      "live"
    );
    updateListenButton();
  }
}

function stopAllListening() {
  stopDemo();
  stopCaptionsMode();
  stopMicMode();
  stopTabAudioMode();
  state.listening = false;
  setStatus("Paused", "idle");
  updateListenButton();
}

// ---- Demo Podcast Simulator ----
function stopDemo() {
  if (state.demoTimer) {
    clearInterval(state.demoTimer);
    state.demoTimer = null;
  }
  els.demoBtn.textContent = "Demo";
}

function startDemo() {
  if (state.demoTimer) {
    stopDemo();
    setStatus("Ready to listen", "idle");
    return;
  }
  if (state.listening) stopAllListening();
  state.seenSession.clear();
  state.demoIdx = 0;
  els.demoBtn.textContent = "Stop";
  setStatus("Playing sample podcast…", "live");
  showNotice("Demo mode: showing how Woxly classifies words & pops up meanings live.", false, 4000);

  const playNext = () => {
    if (state.demoIdx >= DEMO_LINES.length) {
      stopDemo();
      setStatus("Demo finished", "idle");
      return;
    }
    const line = DEMO_LINES[state.demoIdx++];
    handleCaptionChunk({
      text: line.text,
      timestamp: line.ts,
      source: "Sample Podcast",
      title: "Building Focus in the AI Era"
    });
  };

  playNext();
  state.demoTimer = setInterval(playNext, 3400);
}

// ---- Speech Pronunciation ----
function speakWord(word) {
  if (!word || !window.speechSynthesis) return;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(word);
    utter.rate = Number(state.settings.speechRate) || 0.9;
    const voices = window.speechSynthesis.getVoices();
    const preferred =
      voices.find((v) => v.lang === "en-IN") ||
      voices.find((v) => v.lang === "en-GB") ||
      voices.find((v) => v.lang.startsWith("en"));
    if (preferred) utter.voice = preferred;
    window.speechSynthesis.speak(utter);
  } catch (_) {}
}

// ---- CSV Export ----
function exportSavedCSV() {
  if (state.saved.length === 0) {
    showNotice("Save a few words first using the star icon.", false, 3000);
    return;
  }
  const header = ["Word", "Level", "Category", "Part of Speech", "Meaning", "Easy Words", "Hinglish", "Heard In"];
  const esc = (v) => `"${String(v || "").replace(/"/g, '""')}"`;
  const rows = state.saved.map((item) =>
    [
      item.word,
      item.level === 4 ? "Heavy" : "Nearly Heavy",
      item.category,
      item.pos,
      item.meaning,
      item.easy,
      item.hinglish,
      item.context || item.example
    ]
      .map(esc)
      .join(",")
  );
  const csv = [header.join(","), ...rows].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "woxly-saved-vocabulary.csv";
  a.click();
  URL.revokeObjectURL(url);
}

// ---- Event Listeners ----
function bindEvents() {
  els.themeBtn.addEventListener("click", () => {
    state.settings.theme = state.settings.theme === "dark" ? "light" : "dark";
    applyTheme();
    saveSettings();
  });

  els.settingsBtn.addEventListener("click", () => {
    syncSettingsUI();
    els.settingsBackdrop.classList.remove("hidden");
  });

  els.closeSettingsBtn.addEventListener("click", () => {
    els.settingsBackdrop.classList.add("hidden");
  });

  els.settingsBackdrop.addEventListener("click", (ev) => {
    if (ev.target === els.settingsBackdrop) {
      els.settingsBackdrop.classList.add("hidden");
    }
  });

  els.listenBtn.addEventListener("click", () => {
    if (state.listening) stopAllListening();
    else startListening();
  });

  els.demoBtn.addEventListener("click", startDemo);
  els.tryDemoEmptyBtn.addEventListener("click", startDemo);

  document.querySelectorAll(".mode-pill").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const nextMode = btn.dataset.mode;
      if (state.settings.mode === nextMode) return;
      const wasListening = state.listening;
      if (wasListening) stopAllListening();
      state.settings.mode = nextMode;
      saveSettings();
      syncSettingsUI();
      if (wasListening) await startListening();
    });
  });

  document.querySelectorAll("#sensitivityGroup .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.settings.threshold = Number(btn.dataset.threshold);
      saveSettings();
      syncSettingsUI();
    });
  });

  // Hero card actions
  els.heroSpeakBtn.addEventListener("click", () => {
    if (state.currentCard) speakWord(state.currentCard.word);
  });

  els.heroSaveBtn.addEventListener("click", () => {
    if (!state.currentCard) return;
    const key = state.currentCard.word.toLowerCase();
    const idx = state.saved.findIndex((i) => i.word.toLowerCase() === key);
    if (idx >= 0) state.saved.splice(idx, 1);
    else state.saved.unshift({ ...state.currentCard });
    saveWordbook();
    renderSaved();
    els.heroSaveBtn.classList.toggle("saved", idx === -1);
  });

  els.heroKnowBtn.addEventListener("click", () => {
    if (!state.currentCard) return;
    const key = state.currentCard.word.toLowerCase();
    state.known.add(key);
    saveKnown();
    state.feed = state.feed.filter((f) => f.word.toLowerCase() !== key);
    renderFeed();
    showNotice(`Muted "${state.currentCard.word}" — Woxly won't pop it up again.`, false, 3000);
    if (state.feed.length > 0) renderHero(state.feed[0]);
    else {
      els.heroCard.classList.add("hidden");
      els.emptyHero.classList.remove("hidden");
    }
  });

  els.heroJumpBtn.addEventListener("click", () => {
    const ts = parseFloat(els.heroJumpBtn.dataset.ts || "0");
    if (state.activeTabId && Number.isFinite(ts)) {
      chrome.tabs.sendMessage(state.activeTabId, { type: "SEEK_MEDIA", timestamp: ts }, () => {
        void chrome.runtime.lastError;
      });
    }
  });

  // Tabs
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".tab-panel").forEach((p) => p.classList.remove("active"));
      btn.classList.add("active");
      $(`tab-${btn.dataset.tab}`).classList.add("active");
    });
  });

  // Feed filters
  document.querySelectorAll(".filter-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      document.querySelectorAll(".filter-chip").forEach((c) => c.classList.remove("active"));
      chip.classList.add("active");
      state.feedFilter = chip.dataset.filter;
      renderFeed();
    });
  });

  els.clearFeedBtn.addEventListener("click", () => {
    state.feed = [];
    state.seenSession.clear();
    state.stats = { 1: 0, 2: 0, 3: 0, 4: 0 };
    renderFeed();
    updateStatsUI();
  });

  els.exportSavedBtn.addEventListener("click", exportSavedCSV);

  els.clearSavedBtn.addEventListener("click", () => {
    if (state.saved.length === 0) return;
    state.saved = [];
    saveWordbook();
    renderSaved();
  });

  // Manual lookup (supports both single words and multi-word podcast idioms)
  els.lookupForm.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const raw = els.lookupInput.value.trim();
    if (!raw) return;
    const isMulti = /\s|-/.test(raw);
    if (isMulti) {
      const phraseHit = analyzeChunk(raw).matches.find((m) => m.isPhrase);
      if (phraseHit) {
        lookupAndShow(phraseHit.normalized, {
          baseEntry: phraseHit.entry || null,
          level: phraseHit.level || 3,
          isPhrase: true,
          forceShow: true
        });
        els.lookupInput.value = "";
        return;
      }
    }
    const cls = classifyWord(raw);
    lookupAndShow(raw.toLowerCase(), {
      baseEntry: cls.entry || null,
      level: cls.level || 2,
      forceShow: true
    });
    els.lookupInput.value = "";
  });

  // Settings inputs
  els.optHinglish.addEventListener("change", () => {
    state.settings.showHinglish = els.optHinglish.checked;
    saveSettings();
    if (state.currentCard) renderHero(state.currentCard);
  });

  els.optToast.addEventListener("change", () => {
    state.settings.videoToast = els.optToast.checked;
    saveSettings();
    if (state.activeTabId) {
      chrome.tabs.sendMessage(
        state.activeTabId,
        { type: "SET_TOAST_ENABLED", enabled: state.settings.videoToast },
        () => void chrome.runtime.lastError
      );
    }
  });

  els.optDedupe.addEventListener("change", () => {
    state.settings.dedupe = els.optDedupe.checked;
    saveSettings();
  });

  els.optSpeechRate.addEventListener("change", () => {
    state.settings.speechRate = Number(els.optSpeechRate.value) || 0.9;
    saveSettings();
  });

  els.optGeminiKey.addEventListener("change", () => {
    state.settings.geminiKey = els.optGeminiKey.value.trim();
    saveSettings();
  });

  els.optAiContext.addEventListener("change", () => {
    state.settings.aiContext = els.optAiContext.checked;
    saveSettings();
  });

  els.optOpenAiKey.addEventListener("change", () => {
    state.settings.openAiKey = els.optOpenAiKey.value.trim();
    saveSettings();
  });

  els.optTabProvider.addEventListener("change", () => {
    state.settings.tabProvider = els.optTabProvider.value;
    saveSettings();
  });

  els.resetKnownBtn.addEventListener("click", () => {
    state.known.clear();
    saveKnown();
    showNotice("Cleared your muted 'known words' list.", false, 3000);
  });

  // Incoming messages from content scripts & offscreen audio worker
  chrome.runtime.onMessage.addListener((msg) => {
    if (!msg || !msg.type) return;
    if (msg.type === "CAPTION_CHUNK") {
      if (state.listening) handleCaptionChunk(msg.payload);
    } else if (msg.type === "LISTENER_STATUS" && msg.payload) {
      const p = msg.payload;
      if (p.title) {
        els.sourceLabel.textContent = `${p.source || "Listening"} · ${p.title}`;
      } else if (p.source) {
        els.sourceLabel.textContent = p.source;
      }
    } else if (msg.type === "TAB_AUDIO_ERROR") {
      showNotice(`Tab Audio error: ${msg.error}`, true, 6000);
    }
  });
}

// ---- Boot ----
async function init() {
  await loadPersisted();
  syncSettingsUI();
  renderFeed();
  renderSaved();
  updateStatsUI();
  updateListenButton();
  bindEvents();

  // Preload active tab title nicely
  const tab = await getActiveTab();
  if (tab && !isRestrictedUrl(tab.url)) {
    state.activeTabId = tab.id;
    state.activeTabUrl = tab.url;
    els.sourceLabel.textContent = `Ready · ${tab.title || "Current tab"}`;
  }
}

init();
