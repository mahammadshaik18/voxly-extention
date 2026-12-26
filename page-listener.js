// Woxly Content Script — Page Listener
// Captures spoken captions/transcripts from:
//   1. YouTube TimedText tracks synced accurately to video.currentTime
//   2. YouTube live CC DOM overlay (.ytp-caption-segment) as instant fallback
//   3. HTML5 <video>/<audio> textTracks on TED, Coursera, Vimeo, podcasts, news sites
//   4. Common live subtitle / transcript DOM containers (Spotify Web, generic players)
// Also provides:
//   - Timestamp jumping when the user clicks a timestamp chip in the Side Panel
//   - Optional subtle Shadow-DOM floating mini-toast inside the page corner

(() => {
  if (window.__woxlyPageListenerLoaded) return;
  window.__woxlyPageListenerLoaded = true;

  const isYouTube = /(^|\.)youtube\.com$/.test(location.hostname);

  const state = {
    listening: false,
    sourceLabel: isYouTube ? "YouTube Captions" : "Page Subtitles",
    videoId: "",
    videoTitle: "",
    cues: [], // [{ start, end, text }]
    loadedTrackKey: "",
    lastEmittedCueIdx: -1,
    lastDomText: "",
    lastDomEmitTime: 0,
    domObserver: null,
    syncTimer: null,
    textTrackCleanup: [],
    toastEnabled: false,
    toastHost: null,
    toastTimer: null
  };

  function safeSend(msg) {
    try {
      chrome.runtime.sendMessage(msg, () => {
        // Ignore "Receiving end does not exist" when side panel is closed
        void chrome.runtime.lastError;
      });
    } catch (_) {}
  }

  function getActiveMedia() {
    const videos = Array.from(document.querySelectorAll("video"));
    const playingVideo = videos.find((v) => !v.paused && !v.ended && v.readyState > 1);
    if (playingVideo) return playingVideo;
    if (videos.length > 0) return videos[0];

    const audios = Array.from(document.querySelectorAll("audio"));
    return audios.find((a) => !a.paused) || audios[0] || null;
  }

  function getCurrentTime() {
    const media = getActiveMedia();
    return media && Number.isFinite(media.currentTime) ? media.currentTime : 0;
  }

  function getMediaTitle() {
    if (state.videoTitle) return state.videoTitle;
    const ytTitle = document.querySelector("h1.ytd-watch-metadata")?.textContent?.trim();
    if (ytTitle) return ytTitle;
    return document.title.replace(/\s*[-|]\s*(YouTube|Spotify|TED|Coursera).*$/i, "").trim();
  }

  function emitCaption(text, timestamp, source) {
    const cleaned = String(text || "").replace(/\s+/g, " ").trim();
    if (!cleaned || cleaned.length < 3) return;
    safeSend({
      type: "CAPTION_CHUNK",
      payload: {
        text: cleaned,
        timestamp: Number.isFinite(timestamp) ? timestamp : getCurrentTime(),
        source: source || state.sourceLabel,
        title: getMediaTitle(),
        url: location.href
      }
    });
  }

  function emitStatus(extra = {}) {
    safeSend({
      type: "LISTENER_STATUS",
      payload: {
        listening: state.listening,
        source: state.sourceLabel,
        hasTimedTrack: state.cues.length > 0,
        title: getMediaTitle(),
        url: location.href,
        hasMedia: Boolean(getActiveMedia()),
        ...extra
      }
    });
  }

  // ---- YouTube TimedText XML/JSON3 Parser ----
  function decodeHtmlEntities(str) {
    const el = document.createElement("textarea");
    el.innerHTML = str;
    return el.value;
  }

  function parseTimedText(rawText) {
    const trimmed = String(rawText || "").trim();
    if (!trimmed) return [];

    // Try JSON3 first
    if (trimmed.startsWith("{")) {
      try {
        const data = JSON.parse(trimmed);
        const events = Array.isArray(data.events) ? data.events : [];
        const cues = [];
        for (const ev of events) {
          if (!ev.segs) continue;
          const text = ev.segs
            .map((s) => s.utf8 || "")
            .join("")
            .replace(/\n+/g, " ")
            .replace(/\s+/g, " ")
            .trim();
          if (!text) continue;
          const start = (ev.tStartMs || 0) / 1000;
          const dur = (ev.dDurationMs || 3500) / 1000;
          cues.push({ start, end: start + dur, text });
        }
        return cues;
      } catch (_) {}
    }

    // XML timedtext fallback
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(trimmed, "text/xml");
      const nodes = Array.from(doc.querySelectorAll("text"));
      return nodes
        .map((n) => {
          const start = parseFloat(n.getAttribute("start") || "0");
          const dur = parseFloat(n.getAttribute("dur") || "3.5");
          const text = decodeHtmlEntities(n.textContent || "")
            .replace(/\n+/g, " ")
            .replace(/\s+/g, " ")
            .trim();
          return { start, end: start + dur, text };
        })
        .filter((c) => c.text.length > 0);
    } catch (_) {
      return [];
    }
  }

  async function loadYouTubeTrack(videoId, track, title) {
    if (!track?.baseUrl) return;
    const key = `${videoId}:${track.languageCode}:${track.kind}`;
    if (state.loadedTrackKey === key && state.cues.length > 0) return;

    state.videoId = videoId || "";
    state.videoTitle = title || "";
    state.loadedTrackKey = key;
    state.cues = [];
    state.lastEmittedCueIdx = -1;

    try {
      const url = new URL(track.baseUrl);
      url.searchParams.set("fmt", "json3");
      const res = await fetch(url.toString(), { credentials: "include" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      let cues = parseTimedText(text);

      // Some tracks reject fmt=json3; retry raw URL
      if (cues.length === 0) {
        const res2 = await fetch(track.baseUrl, { credentials: "include" });
        if (res2.ok) cues = parseTimedText(await res2.text());
      }

      if (cues.length > 0) {
        state.cues = cues;
        state.sourceLabel = `YouTube Captions (${track.kind === "asr" ? "Auto" : "CC"})`;
        emitStatus({ hasTimedTrack: true });
      }
    } catch (_) {
      // Live DOM caption observer remains active as seamless backup
    }
  }

  // Merge small rolling auto-caption cues into readable sentence windows
  function startYouTubeCueSync() {
    if (state.syncTimer) clearInterval(state.syncTimer);
    state.syncTimer = setInterval(() => {
      if (!state.listening) return;

      // Detect SPA video change on YouTube
      if (isYouTube) {
        const currentVid = new URLSearchParams(location.search).get("v") || "";
        if (currentVid && currentVid !== state.videoId) {
          state.videoId = currentVid;
          state.cues = [];
          state.loadedTrackKey = "";
          state.lastEmittedCueIdx = -1;
          requestYouTubeMeta();
        }
      }

      if (state.cues.length === 0) return;
      const video = getActiveMedia();
      if (!video || video.paused || video.ended) return;

      const t = video.currentTime;
      // Pick the latest cue whose start time has been reached (handles overlapping ASR cues)
      let found = -1;
      for (let i = state.cues.length - 1; i >= 0; i--) {
        const c = state.cues[i];
        if (t >= c.start - 0.12 && t <= c.end + 0.6) {
          found = i;
          break;
        }
        if (c.start < t - 8) break;
      }

      if (found === -1 || found === state.lastEmittedCueIdx) return;

      // Emit the new cue plus brief context from the previous cue when short (helps catch idioms!)
      const cue = state.cues[found];
      let text = cue.text;
      if (found > 0 && cue.text.split(/\s+/).length <= 5) {
        const prev = state.cues[found - 1];
        if (cue.start - prev.start < 5) {
          text = `${prev.text} ${cue.text}`;
        }
      }
      state.lastEmittedCueIdx = found;
      emitCaption(text, cue.start, state.sourceLabel);
    }, 350);
  }

  function requestYouTubeMeta() {
    window.postMessage({ source: "WOXLY_CONTENT", type: "REQUEST_CAPTION_META" }, location.origin);
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== location.origin) return;
    if (event.data?.source === "WOXLY_YT_BRIDGE" && event.data?.type === "CAPTION_META") {
      const { videoId, title, track } = event.data;
      state.videoTitle = title || state.videoTitle;
      if (track) {
        loadYouTubeTrack(videoId, track, title);
      } else {
        emitStatus({ hasTimedTrack: false });
      }
    }
  });

  // ---- Live DOM Caption Observer (YouTube CC + Spotify lyrics/transcript + generic players) ----
  function extractLiveDomCaption() {
    // 1. YouTube live caption segments
    if (isYouTube) {
      const segs = Array.from(document.querySelectorAll(".ytp-caption-segment"));
      if (segs.length > 0) {
        return segs.map((s) => s.textContent || "").join(" ").replace(/\s+/g, " ").trim();
      }
    }

    // 2. TED / Coursera / Vimeo / Spotify active subtitle lines
    const selectors = [
      "[data-testid='lyrics-line'].active",
      "[data-testid='fullscreen-lyric'].active",
      ".vp-captions span",
      ".vjs-text-track-display",
      ".rc-Phrase.active",
      ".captions-display--captions-cue-text--ECkJu",
      "[class*='caption-text']",
      "[class*='subtitle-text']"
    ];
    for (const sel of selectors) {
      const nodes = Array.from(document.querySelectorAll(sel));
      if (nodes.length > 0) {
        const txt = nodes.map((n) => n.textContent || "").join(" ").replace(/\s+/g, " ").trim();
        if (txt.length >= 3) return txt;
      }
    }
    return "";
  }

  function startDomObserver() {
    if (state.domObserver) state.domObserver.disconnect();
    let debounce = null;
    state.domObserver = new MutationObserver(() => {
      if (!state.listening) return;
      // Prefer YouTube timed track when available to avoid duplicate firing
      if (isYouTube && state.cues.length > 0) return;

      if (debounce) return;
      debounce = setTimeout(() => {
        debounce = null;
        const text = extractLiveDomCaption();
        if (!text) return;
        const now = Date.now();
        if (text === state.lastDomText && now - state.lastDomEmitTime < 6000) return;
        // Skip tiny prefix repeats from rolling live captions
        let toEmit = text;
        if (
          state.lastDomText &&
          text.startsWith(state.lastDomText) &&
          text.length - state.lastDomText.length < 3
        ) {
          return;
        }
        state.lastDomText = text;
        state.lastDomEmitTime = now;
        emitCaption(toEmit, getCurrentTime(), isYouTube ? "YouTube Live CC" : "Page Subtitles");
      }, 280);
    });

    state.domObserver.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true
    });
  }

  // ---- HTML5 TextTrack Listener (Vimeo, Coursera, TED, HTML5 video/audio podcasts) ----
  function attachTextTracks() {
    state.textTrackCleanup.forEach((fn) => fn());
    state.textTrackCleanup = [];

    const mediaEls = Array.from(document.querySelectorAll("video, audio"));
    for (const el of mediaEls) {
      const tracks = el.textTracks;
      if (!tracks) continue;
      for (let i = 0; i < tracks.length; i++) {
        const track = tracks[i];
        if (track.kind !== "subtitles" && track.kind !== "captions") continue;
        // Use "hidden" mode only if currently disabled so we don't force visual captions unexpectedly
        if (track.mode === "disabled") {
          try {
            track.mode = "hidden";
          } catch (_) {}
        }
        const onCue = () => {
          if (!state.listening) return;
          if (isYouTube && state.cues.length > 0) return;
          const active = track.activeCues;
          if (!active || active.length === 0) return;
          const text = Array.from(active)
            .map((c) => (c.text || "").replace(/<[^>]+>/g, " "))
            .join(" ")
            .replace(/\s+/g, " ")
            .trim();
          if (text && text !== state.lastDomText) {
            state.lastDomText = text;
            emitCaption(text, el.currentTime, "Video Subtitles");
          }
        };
        track.addEventListener("cuechange", onCue);
        state.textTrackCleanup.push(() => track.removeEventListener("cuechange", onCue));
      }
    }
  }

  // ---- Optional Subtle In-Video Floating Mini-Toast (Shadow DOM) ----
  function showMiniToast(card) {
    if (!state.toastEnabled || !card?.word) return;
    if (!state.toastHost) {
      const host = document.createElement("div");
      host.id = "woxly-mini-toast-host";
      host.style.cssText =
        "position:fixed;top:20px;right:20px;z-index:2147483647;pointer-events:none;font-family:system-ui,-apple-system,sans-serif;";
      const shadow = host.attachShadow({ mode: "open" });
      shadow.innerHTML = `
        <style>
          .toast {
            width: 280px;
            background: rgba(15, 17, 23, 0.92);
            backdrop-filter: blur(12px);
            border: 1px solid rgba(167, 139, 250, 0.35);
            border-radius: 14px;
            padding: 12px 14px;
            color: #f8fafc;
            box-shadow: 0 14px 36px rgba(0,0,0,0.45);
            transform: translateY(-8px);
            opacity: 0;
            transition: all 0.25s ease;
          }
          .toast.show { transform: translateY(0); opacity: 1; }
          .top { display:flex; align-items:center; justify-content:space-between; margin-bottom:4px; }
          .word { font-size:15px; font-weight:700; color:#fff; }
          .badge {
            font-size:10px; font-weight:700; text-transform:uppercase; letter-spacing:0.05em;
            padding:2px 7px; border-radius:999px;
          }
          .badge.heavy { background: rgba(251,113,133,0.18); color:#fda4af; }
          .badge.nearly { background: rgba(251,191,36,0.18); color:#fde68a; }
          .meaning { font-size:12.5px; line-height:1.45; color:#cbd5e1; margin:0; }
        </style>
        <div class="toast" id="woxlyToast">
          <div class="top">
            <span class="word" id="tWord"></span>
            <span class="badge" id="tBadge"></span>
          </div>
          <p class="meaning" id="tMeaning"></p>
        </div>
      `;
      document.documentElement.appendChild(host);
      state.toastHost = host;
    }

    const shadow = state.toastHost.shadowRoot;
    const toast = shadow.getElementById("woxlyToast");
    shadow.getElementById("tWord").textContent = card.word;
    const badge = shadow.getElementById("tBadge");
    badge.textContent = card.level === 4 ? "Heavy" : "Nearly Heavy";
    badge.className = `badge ${card.level === 4 ? "heavy" : "nearly"}`;
    shadow.getElementById("tMeaning").textContent = card.easy || card.meaning || "";
    toast.classList.add("show");

    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      toast.classList.remove("show");
    }, 5200);
  }

  function startListening() {
    state.listening = true;
    state.lastDomText = "";
    state.lastEmittedCueIdx = -1;
    if (isYouTube) requestYouTubeMeta();
    attachTextTracks();
    startDomObserver();
    startYouTubeCueSync();
    emitStatus();
  }

  function stopListening() {
    state.listening = false;
    if (state.domObserver) {
      state.domObserver.disconnect();
      state.domObserver = null;
    }
    if (state.syncTimer) {
      clearInterval(state.syncTimer);
      state.syncTimer = null;
    }
    state.textTrackCleanup.forEach((fn) => fn());
    state.textTrackCleanup = [];
    emitStatus();
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;
    if (msg.type === "START_LISTENING") {
      if (typeof msg.toastEnabled === "boolean") state.toastEnabled = msg.toastEnabled;
      startListening();
      sendResponse({ ok: true, source: state.sourceLabel, hasMedia: Boolean(getActiveMedia()) });
    } else if (msg.type === "STOP_LISTENING") {
      stopListening();
      sendResponse({ ok: true });
    } else if (msg.type === "SET_TOAST_ENABLED") {
      state.toastEnabled = Boolean(msg.enabled);
      sendResponse({ ok: true });
    } else if (msg.type === "SHOW_MINI_TOAST") {
      showMiniToast(msg.card);
      sendResponse({ ok: true });
    } else if (msg.type === "SEEK_MEDIA") {
      const media = getActiveMedia();
      if (media && Number.isFinite(msg.timestamp)) {
        media.currentTime = Math.max(0, msg.timestamp);
        if (media.paused) media.play().catch(() => {});
        sendResponse({ ok: true });
      } else {
        sendResponse({ ok: false });
      }
    } else if (msg.type === "PING_LISTENER") {
      sendResponse({
        ok: true,
        listening: state.listening,
        source: state.sourceLabel,
        hasTimedTrack: state.cues.length > 0,
        hasMedia: Boolean(getActiveMedia()),
        title: getMediaTitle(),
        url: location.href
      });
    }
  });
})();
