// Woxly Background Service Worker (Manifest V3)
// - Opens the Woxly Side Panel directly when the user clicks the extension icon
// - Resolves definitions via Offline Dictionary -> Local Cache -> Free Dictionary API -> Wiktionary -> Optional Gemini AI
// - Manages optional MV3 Offscreen Document for direct Tab Audio AI transcription (headphones, no captions!)

import { lookupWordEntry } from "../engine/lookup.js";

const OFFSCREEN_PATH = "offscreen/offscreen.html";

// Open Side Panel on toolbar icon click immediately
chrome.runtime.onInstalled.addListener(() => {
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
});

if (chrome.sidePanel?.setPanelBehavior) {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
}

async function lookupWord(payload) {
  return lookupWordEntry(payload || {});
}

// ---- Tab Audio Capture via Offscreen Document (Optional BYO-Key Mode) ----
async function hasOffscreenDocument() {
  if (chrome.runtime.getContexts) {
    const contexts = await chrome.runtime.getContexts({
      contextTypes: ["OFFSCREEN_DOCUMENT"],
      documentUrls: [chrome.runtime.getURL(OFFSCREEN_PATH)]
    });
    return contexts.length > 0;
  }
  return false;
}

async function ensureOffscreenDocument() {
  if (await hasOffscreenDocument()) return;
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: ["USER_MEDIA", "AUDIO_PLAYBACK"],
    justification: "Capture active tab audio for live vocabulary transcription."
  });
}

async function startTabAudioCapture({ tabId, provider, apiKey }) {
  if (!tabId) throw new Error("No active tab found.");
  if (!apiKey) throw new Error("Add a Gemini or OpenAI API key in Settings for Tab Audio mode.");

  const streamId = await new Promise((resolve, reject) => {
    chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (id) => {
      if (chrome.runtime.lastError || !id) {
        reject(new Error(chrome.runtime.lastError?.message || "Could not capture tab audio."));
      } else {
        resolve(id);
      }
    });
  });

  await ensureOffscreenDocument();
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(
      {
        target: "offscreen",
        type: "START_TAB_AUDIO",
        streamId,
        provider,
        apiKey
      },
      (res) => {
        if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
        if (!res?.ok) return reject(new Error(res?.error || "Tab audio recorder failed to start."));
        resolve(res);
      }
    );
  });
}

async function stopTabAudioCapture() {
  if (!(await hasOffscreenDocument())) return;
  try {
    await chrome.runtime.sendMessage({ target: "offscreen", type: "STOP_TAB_AUDIO" });
  } catch (_) {}
  try {
    await chrome.offscreen.closeDocument();
  } catch (_) {}
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.type) return;

  if (msg.type === "LOOKUP_WORD") {
    lookupWord(msg.payload || {})
      .then((entry) => sendResponse({ ok: true, entry }))
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }

  if (msg.type === "ENSURE_CONTENT_SCRIPT") {
    const tabId = msg.tabId;
    if (!tabId) {
      sendResponse({ ok: false, error: "Missing tabId" });
      return;
    }
    chrome.scripting
      .executeScript({ target: { tabId }, files: ["content/page-listener.js"] })
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }

  if (msg.type === "START_TAB_AUDIO_CAPTURE") {
    startTabAudioCapture(msg.payload || {})
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }

  if (msg.type === "STOP_TAB_AUDIO_CAPTURE") {
    stopTabAudioCapture()
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg.type === "SHOW_VIDEO_TOAST") {
    const { tabId, card } = msg;
    if (tabId && card) {
      chrome.tabs.sendMessage(tabId, { type: "SHOW_MINI_TOAST", card }, () => {
        void chrome.runtime.lastError;
      });
    }
    sendResponse({ ok: true });
    return;
  }
});
