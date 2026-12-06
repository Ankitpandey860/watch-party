import { VideoTile } from "./VideoTile";
import { cn } from "../../utils/cn";

// Columns grow with the number of people; phones always get at most two so tiles stay watchable.
function columns(n) {
  if (n <= 1) return "grid-cols-1 mx-auto max-w-md";
  if (n <= 4) return "grid-cols-2";
  if (n <= 9) return "grid-cols-2 sm:grid-cols-3";
  return "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4";
}

/** Responsive grid of participant tiles; you first, then the active speaker, then everyone else. */
export function VideoGrid({ tiles }) {
  const ordered = [...tiles].sort(
    (a, b) => Number(b.isLocal) - Number(a.isLocal) || Number(b.speaking) - Number(a.speaking),
  );
  return (
    <ul className={cn("grid gap-2", columns(ordered.length))} aria-label="Call participants">
      {ordered.map((t) => (
        <VideoTile key={t.identity} tile={t} />
      ))}
    </ul>
  );
}

export default VideoGrid;
