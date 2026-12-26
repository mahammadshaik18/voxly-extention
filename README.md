# Woxly — Live Vocabulary Helper for YouTube & Podcasts

Woxly listens while you watch YouTube videos or podcasts, classifies spoken words as **Simple**, **Common**, **Nearly Heavy**, or **Heavy**, and pops up clear, easy-to-read meanings right in your Chrome **Side Panel** — so you never have to pause and search.

Built with Indian English listeners in mind: everyday familiar terms stay quiet, while tricky podcast idioms, business jargon, and heavy vocabulary pop up with plain-English explanations, relatable analogies, and optional **Hinglish hints**.

## How to Install in Chrome

1. Unzip `woxly-extension.zip` to a folder on your computer.
2. Open Chrome and go to `chrome://extensions`.
3. Turn on **Developer mode** (top-right toggle).
4. Click **Load unpacked**.
5. Select the unzipped `woxly-extension` folder (the one containing `manifest.json`).
6. Pin **Woxly** from the Extensions puzzle icon so it's always one click away.

## How to Use

1. Open any YouTube video or podcast page.
2. Click the **Woxly** icon in your toolbar to open the Side Panel.
3. Click **Start Listening**.
4. Keep watching! Whenever a word crosses your chosen level (**Nearly Heavy +** or **Heavy Only**), its meaning pops up smoothly in the Side Panel.

### Three Listening Modes
- **Auto Captions (Default — Free, Zero Setup)**: Syncs directly with YouTube timed captions (even when visual CC is off!), YouTube live CC, and HTML5 subtitles/transcripts on TED, Coursera, Vimeo, Spotify Web, etc. Works silently with headphones!
- **Live Mic**: Uses Chrome's built-in speech recognition to listen directly to podcasts played on speakers (great for sites without captions).
- **Tab Audio AI (Optional)**: Paste your own Gemini or OpenAI API key in **Settings** to transcribe tab audio directly even while wearing headphones on uncaptioned podcasts.

### Handy Features
- **Try Sample Podcast (`Demo`)**: Test Woxly instantly with a built-in podcast clip.
- **Live Heard Ticker**: Color-coded words stream live — click any word to inspect its meaning immediately.
- **Hinglish Hints**: Toggle short Romanized Hindi cues on or off inside Settings.
- **Mini Video Toast**: Optionally show a subtle corner pop-up right over the video itself.
- **Pronunciation Button (`🔊`)**: Hear tricky words spoken clearly at adjustable speed.
- **"I Know This" (`✓`)**: Mute words you already know so Woxly adapts to you.
- **Saved Wordbook & CSV Export**: Star useful words to review or export later.
- **Timestamp Jump (`↺ 1:23`)**: Jump straight back to the moment the speaker said the word on YouTube.

## Privacy
Woxly runs completely locally in your browser using its built-in vocabulary engine. Only unknown words are looked up via free public dictionary APIs (`dictionaryapi.dev` / Wiktionary) and cached locally. Any optional Gemini or OpenAI key you enter stays strictly inside your browser's `chrome.storage.local`.
