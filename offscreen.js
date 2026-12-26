// Woxly Offscreen Document — Direct Tab Audio Capture (Optional BYO-Key Mode)
// Captures short audio chunks from the active tab (even when wearing headphones with no captions),
// keeps audio playing back normally to the user, and transcribes via Gemini Flash or OpenAI Whisper.

let mediaStream = null;
let audioCtx = null;
let recorder = null;
let running = false;
let chunkTimer = null;
let config = { provider: "gemini", apiKey: "" };

const CHUNK_MS = 6500;

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || "");
      const idx = result.indexOf(",");
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function transcribeWithGemini(blob) {
  const b64 = await blobToBase64(blob);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(config.apiKey)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            {
              text: "Transcribe the spoken English words in this short audio clip verbatim. Return only the spoken text, or an empty string if there is only music or silence."
            },
            {
              inlineData: {
                mimeType: "audio/webm",
                data: b64
              }
            }
          ]
        }
      ],
      generationConfig: { temperature: 0 }
    })
  });
  if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
  const data = await res.json();
  return (data?.candidates?.[0]?.content?.parts?.[0]?.text || "").trim();
}

async function transcribeWithOpenAI(blob) {
  const form = new FormData();
  form.append("file", blob, "clip.webm");
  form.append("model", "whisper-1");
  form.append("language", "en");
  const res = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: `Bearer ${config.apiKey}` },
    body: form
  });
  if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
  const data = await res.json();
  return (data?.text || "").trim();
}

async function handleAudioBlob(blob) {
  if (!blob || blob.size < 2000 || !running) return;
  try {
    const text =
      config.provider === "openai"
        ? await transcribeWithOpenAI(blob)
        : await transcribeWithGemini(blob);
    if (text && text.length >= 3) {
      chrome.runtime.sendMessage(
        {
          type: "CAPTION_CHUNK",
          payload: {
            text,
            timestamp: 0,
            source: `Tab Audio (${config.provider === "openai" ? "Whisper" : "Gemini"})`,
            title: "Live Tab Audio"
          }
        },
        () => void chrome.runtime.lastError
      );
    }
  } catch (err) {
    chrome.runtime.sendMessage(
      { type: "TAB_AUDIO_ERROR", error: String(err?.message || err) },
      () => void chrome.runtime.lastError
    );
  }
}

function recordNextSlice() {
  if (!running || !mediaStream) return;
  const chunks = [];
  try {
    const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
      ? "audio/webm;codecs=opus"
      : "audio/webm";
    recorder = new MediaRecorder(mediaStream, { mimeType: mime });
  } catch (err) {
    return;
  }

  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };
  recorder.onstop = () => {
    if (chunks.length > 0) {
      const blob = new Blob(chunks, { type: "audio/webm" });
      handleAudioBlob(blob);
    }
    if (running) recordNextSlice();
  };

  recorder.start();
  clearTimeout(chunkTimer);
  chunkTimer = setTimeout(() => {
    if (recorder && recorder.state === "recording") {
      try {
        recorder.stop();
      } catch (_) {}
    }
  }, CHUNK_MS);
}

async function startCapture({ streamId, provider, apiKey }) {
  stopCapture();
  config = { provider: provider || "gemini", apiKey: apiKey || "" };

  mediaStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      mandatory: {
        chromeMediaSource: "tab",
        chromeMediaSourceId: streamId
      }
    },
    video: false
  });

  // Route captured audio back to speakers so the user keeps hearing the video normally!
  audioCtx = new AudioContext();
  const source = audioCtx.createMediaStreamSource(mediaStream);
  source.connect(audioCtx.destination);

  running = true;
  recordNextSlice();
}

function stopCapture() {
  running = false;
  clearTimeout(chunkTimer);
  chunkTimer = null;
  if (recorder) {
    try {
      if (recorder.state !== "inactive") recorder.stop();
    } catch (_) {}
    recorder = null;
  }
  if (mediaStream) {
    mediaStream.getTracks().forEach((t) => t.stop());
    mediaStream = null;
  }
  if (audioCtx) {
    audioCtx.close().catch(() => {});
    audioCtx = null;
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.target !== "offscreen") return;
  if (msg.type === "START_TAB_AUDIO") {
    startCapture(msg)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: String(err?.message || err) }));
    return true;
  }
  if (msg.type === "STOP_TAB_AUDIO") {
    stopCapture();
    sendResponse({ ok: true });
  }
});
