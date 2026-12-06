import { useEffect, useRef } from "react";
import { Mic, MicOff, VideoOff } from "lucide-react";
import { Avatar } from "../Avatar";
import { cn } from "../../utils/cn";

/**
 * One participant: their video, or an avatar when the camera is off; name; mic/camera status; a ring while
 * they're the active speaker. Your own video is mirrored and never played back to you (no echo).
 */
export function VideoTile({ tile }) {
  const ref = useRef(null);
  const track = tile.cameraOn ? tile.videoTrack : null;

  useEffect(() => {
    const el = ref.current;
    if (!track || !el) return undefined;
    track.attach(el);
    return () => {
      track.detach(el);
    };
  }, [track]);

  return (
    <li
      aria-label={`${tile.name}${tile.isLocal ? " (you)" : ""}, microphone ${tile.micOn ? "on" : "off"}, camera ${tile.cameraOn ? "on" : "off"}${tile.speaking ? ", speaking" : ""}`}
      data-speaking={tile.speaking ? "true" : "false"}
      className={cn(
        "relative aspect-video min-w-0 overflow-hidden rounded-xl bg-black/60 ring-2 transition-shadow",
        tile.speaking ? "ring-[oklch(0.7_0.17_155)]" : "ring-white/10",
      )}
    >
      {track ? (
        <video
          ref={ref}
          autoPlay
          playsInline
          muted // video element only: remote AUDIO plays through its own element
          className={cn("h-full w-full object-cover", tile.isLocal && "-scale-x-100")}
          data-testid="tile-video"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center" data-testid="tile-avatar">
          <Avatar name={tile.name} size={56} />
        </div>
      )}
      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between gap-2 bg-gradient-to-t from-black/80 to-transparent px-2 pb-1.5 pt-6 text-xs text-white">
        <span className="truncate font-medium">
          {tile.name}
          {tile.isLocal ? " (you)" : ""}
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          {!tile.cameraOn && <VideoOff className="h-3.5 w-3.5 opacity-80" aria-hidden="true" />}
          {tile.micOn ? (
            <Mic className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <MicOff className="h-3.5 w-3.5 text-destructive" aria-hidden="true" />
          )}
        </span>
      </div>
    </li>
  );
}

export default VideoTile;
