import { useState } from "react";
import { Film, Tv } from "lucide-react";
import { cn } from "../../utils/cn";

/** Poster, title, year and a short description for one search result. A broken poster falls back to an icon. */
export function MediaCard({ item, onOpen, className = "" }) {
  const [posterFailed, setPosterFailed] = useState(false);
  const Icon = item.mediaType === "tv" ? Tv : Film;
  return (
    <li className={className}>
      <button
        type="button"
        onClick={() => onOpen(item)}
        aria-label={`${item.title}${item.releaseYear ? ` (${item.releaseYear})` : ""} — view details`}
        className={cn(
          "group flex h-full w-full flex-col overflow-hidden rounded-xl border border-white/10 bg-white/[0.03]",
          "text-left transition hover:border-white/25 hover:bg-white/[0.06] focus:outline-none focus:ring-2 focus:ring-primary",
        )}
      >
        <div className="relative aspect-[2/3] w-full bg-black/40">
          {item.posterUrl && !posterFailed ? (
            <img
              src={item.posterUrl}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => setPosterFailed(true)}
              className="h-full w-full object-cover transition group-hover:scale-[1.02]"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-muted-foreground">
              <Icon className="h-8 w-8" aria-hidden="true" />
            </div>
          )}
          <span className="absolute left-2 top-2 rounded-md bg-black/70 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-white/85">
            {item.mediaType === "tv" ? "TV" : "Movie"}
          </span>
        </div>
        <div className="space-y-1 p-2.5">
          <p className="line-clamp-2 text-sm font-medium leading-snug">{item.title}</p>
          <p className="text-xs text-muted-foreground">{item.releaseYear || "Year unknown"}</p>
          {item.description && (
            <p className="line-clamp-2 text-xs text-muted-foreground/90">{item.description}</p>
          )}
        </div>
      </button>
    </li>
  );
}

export default MediaCard;
