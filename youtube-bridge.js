// Woxly YouTube MAIN-world bridge
// Reads the active YouTube player's caption track metadata so the isolated content script
// can sync spoken words with exact video timestamps (even when visual CC is turned off).
(() => {
  if (window.__woxlyBridgeLoaded) return;
  window.__woxlyBridgeLoaded = true;

  function pickBestEnglishTrack(tracks) {
    if (!Array.isArray(tracks) || tracks.length === 0) return null;
    const isEn = (t) =>
      typeof t?.languageCode === "string" && t.languageCode.toLowerCase().startsWith("en");
    const enTracks = tracks.filter(isEn);
    if (enTracks.length === 0) return tracks[0];
    // Prefer manual English captions over auto-generated ("asr") when available, else English-India/US/GB
    const manual = enTracks.filter((t) => t.kind !== "asr");
    const pool = manual.length > 0 ? manual : enTracks;
    return (
      pool.find((t) => t.languageCode === "en-IN") ||
      pool.find((t) => t.languageCode === "en") ||
      pool.find((t) => t.languageCode === "en-US") ||
      pool.find((t) => t.languageCode === "en-GB") ||
      pool[0]
    );
  }

  function getPlayerResponse() {
    try {
      const player = document.getElementById("movie_player");
      if (player && typeof player.getPlayerResponse === "function") {
        const res = player.getPlayerResponse();
        if (res && res.captions) return res;
      }
    } catch (_) {}
    try {
      if (window.ytInitialPlayerResponse && window.ytInitialPlayerResponse.captions) {
        return window.ytInitialPlayerResponse;
      }
    } catch (_) {}
    return null;
  }

  function sendCaptionMetadata() {
    try {
      const urlParams = new URLSearchParams(window.location.search);
      const videoId = urlParams.get("v") || "";
      const res = getPlayerResponse();
      const tracks = res?.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
      const best = pickBestEnglishTrack(tracks);
      const title =
        res?.videoDetails?.title ||
        document.querySelector("h1.ytd-watch-metadata")?.textContent?.trim() ||
        document.title.replace(/\s*-\s*YouTube$/, "");

      window.postMessage(
        {
          source: "WOXLY_YT_BRIDGE",
          type: "CAPTION_META",
          videoId,
          title,
          track: best
            ? {
                baseUrl: best.baseUrl,
                languageCode: best.languageCode,
                kind: best.kind || "manual",
                name: best.name?.simpleText || best.name?.runs?.[0]?.text || best.languageCode
              }
            : null
        },
        window.location.origin
      );
    } catch (_) {}
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return;
    if (event.data?.source === "WOXLY_CONTENT" && event.data?.type === "REQUEST_CAPTION_META") {
      sendCaptionMetadata();
    }
  });

  // Re-notify on YouTube SPA navigation
  document.addEventListener("yt-navigate-finish", () => {
    setTimeout(sendCaptionMetadata, 600);
    setTimeout(sendCaptionMetadata, 1800);
  });
})();
