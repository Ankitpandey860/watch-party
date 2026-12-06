import { useEffect, useRef, useState } from "react";
import providerRegistry from "../../providers";
import { createHtml5Adapter, describeHtml5Error } from "./adapters/html5";
import { useSyncedPlayer } from "./sync/useSyncedPlayer";
import { PlayerFrame } from "./PlayerFrame";
import { useRoom } from "../../context/RoomContext";

// Native <video> seeks are precise, so tighter tolerances than the SDK players keep everyone close.
const TOLERANCES = { seek: 1, drift: 0.4 };

/** A plain https video file (public-domain / open-license / user-owned) in an HTML5 <video>. */
export function DirectPlayer({ videoUrl, playing, providerLabel = "Direct video" }) {
  const media = providerRegistry.resolve(videoUrl, "direct");
  const src = media?.mediaId || "";
  const videoRef = useRef(null);
  const [adapter, setAdapter] = useState(null);
  const [error, setError] = useState(null);
  const { reportPlayerStatus } = useRoom();

  const sync = useSyncedPlayer({ adapter, tolerances: TOLERANCES });
  const handlers = useRef(sync);
  handlers.current = sync;
  const report = useRef(reportPlayerStatus);
  report.current = reportPlayerStatus;

  useEffect(() => {
    const video = videoRef.current;
    if (!src || !video) return undefined;
    setError(null);
    const onEvent = (ev) => {
      const h = handlers.current;
      if (ev.type === "play") h.onPlayState(true);
      else if (ev.type === "pause") h.onPlayState(false);
      else if (ev.type === "seek" && Number.isFinite(ev.time)) h.onSeek(ev.time);
      else if (ev.type === "rate") h.onRate(ev.rate);
      else if (ev.type === "buffering") h.onBuffering(ev.value);
      else if (ev.type === "error") {
        setError(describeHtml5Error(ev.error));
        report.current?.("unsupported");
      }
    };
    const created = createHtml5Adapter(video, onEvent);
    setAdapter(created);
    return () => {
      setAdapter(null);
      created.destroy();
    };
  }, [src]);

  return (
    <PlayerFrame
      providerLabel={providerLabel}
      playing={playing}
      buffering={sync.buffering}
      blocked={sync.blocked}
      onResume={sync.resume}
      error={error ? { title: "This video can't be played", message: error.message } : null}
      empty={
        src
          ? null
          : {
              title: "No video selected",
              description: "Pick a title from Movies, or paste a link to a video file.",
            }
      }
    >
      <video
        ref={videoRef}
        key={src}
        src={src}
        className="h-full w-full bg-black"
        controls
        playsInline
        preload="metadata"
        referrerPolicy="no-referrer"
        data-testid="direct-video"
      />
    </PlayerFrame>
  );
}

export default DirectPlayer;
