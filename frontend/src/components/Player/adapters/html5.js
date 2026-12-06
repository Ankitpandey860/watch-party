import { makeCaps } from "./contract";

// Wraps a plain HTMLVideoElement in the PlayerAdapter contract. Native events are normalised to the
// same shape the other adapters emit: { type: "play"|"pause"|"seek"|"rate"|"buffering"|"error", ... }.
// `play()` returns the element's promise, so a browser autoplay block rejects and the sync engine
// shows its "Join playback" prompt exactly as it does for the SDK players.
export function createHtml5Adapter(video, emit = () => {}) {
  const on = {
    play: () => emit({ type: "play" }),
    pause: () => emit({ type: "pause" }),
    seeked: () => emit({ type: "seek", time: video.currentTime }),
    ratechange: () => emit({ type: "rate", rate: video.playbackRate }),
    waiting: () => emit({ type: "buffering", value: true }),
    playing: () => emit({ type: "buffering", value: false }),
    canplay: () => emit({ type: "buffering", value: false }),
    error: () => emit({ type: "error", error: video.error }),
  };
  for (const [name, fn] of Object.entries(on)) video.addEventListener(name, fn);
  let destroyed = false;

  return {
    id: "direct",
    caps: makeCaps({ play: true, pause: true, seek: true, rate: true, volume: true }),
    play: () => video.play(),
    pause: () => video.pause(),
    seekTo: (sec) => {
      video.currentTime = sec;
    },
    getCurrentTime: () => video.currentTime || 0,
    getDuration: () => (Number.isFinite(video.duration) ? video.duration : 0),
    setVolume: (v) => {
      video.volume = Math.min(1, Math.max(0, v / 100));
    },
    getRate: () => video.playbackRate || 1,
    setRate: (r) => {
      video.playbackRate = r;
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const [name, fn] of Object.entries(on)) video.removeEventListener(name, fn);
      try {
        video.pause();
      } catch {
        /* ignore */
      }
    },
  };
}

/** MediaError -> { code, message } in user-facing words (never leaks internals). */
export function describeHtml5Error(err) {
  // 1 aborted, 2 network, 3 decode, 4 source not supported
  switch (err?.code) {
    case 2:
      return {
        code: "network",
        message: "The video couldn't be downloaded. Check your connection or try another source.",
      };
    case 3:
      return {
        code: "decode",
        message: "Your browser couldn't decode this video. Try another source or format.",
      };
    case 4:
      return {
        code: "unsupported",
        message:
          "This video can't be played here: the file is unavailable, blocked, or in a format your browser doesn't support.",
      };
    default:
      return { code: "unavailable", message: "This video can't be played here." };
  }
}
