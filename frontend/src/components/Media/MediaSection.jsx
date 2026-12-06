import { useState } from "react";
import { AlertTriangle, Clapperboard, Search } from "lucide-react";
import { Button } from "../Buttons/Button";
import { EmptyState } from "../EmptyState";
import { Spinner } from "../Loader";
import { Sidebar } from "../Sidebar/Sidebar";
import { MediaCard } from "./MediaCard";
import { MediaDetailsModal } from "./MediaDetailsModal";
import { useMediaSearch } from "../../hooks/useMediaSearch";
import mediaService from "../../services/mediaService";
import { cn } from "../../utils/cn";

const TYPES = [
  { id: "all", label: "All" },
  { id: "movie", label: "Movies" },
  { id: "tv", label: "TV" },
];

/**
 * The Movies section: search, results grid, details modal. It knows nothing about providers: it renders
 * what the media API returns. `onShare(source, item)` is supplied by the room (it calls change_video).
 */
export function MediaSection({ canShare, onShare, service = mediaService }) {
  const [text, setText] = useState("");
  const [type, setType] = useState("all");
  const [selected, setSelected] = useState(null);
  const s = useMediaSearch({ service });

  const submit = (e) => {
    e.preventDefault();
    if (text.trim()) s.search(text, type);
  };

  const share = async (source, item) => {
    const ok = await onShare?.(source, item);
    if (ok !== false) setSelected(null);
  };

  return (
    <Sidebar className="p-4">
      <form onSubmit={submit} role="search" aria-label="Search movies and TV" className="space-y-2">
        <div className="flex gap-2">
          <input
            type="search"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={100}
            placeholder="Search movies and TV…"
            aria-label="Search movies and TV"
            className="h-10 min-w-0 flex-1 rounded-xl border border-white/10 bg-white/[0.04] px-3 text-sm outline-none focus:border-primary"
          />
          <Button type="submit" size="sm" disabled={!text.trim()}>
            <Search className="h-4 w-4" aria-hidden="true" /> Search
          </Button>
        </div>
        <div role="radiogroup" aria-label="Type" className="flex gap-1">
          {TYPES.map((t) => (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={type === t.id}
              onClick={() => setType(t.id)}
              className={cn(
                "rounded-lg px-2.5 py-1 text-xs font-medium transition-colors",
                type === t.id
                  ? "bg-white/[0.1] text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
      </form>

      <div className="mt-3 min-h-0 flex-1 overflow-y-auto pr-1" aria-live="polite">
        {s.status === "idle" && (
          <EmptyState
            icon={Clapperboard}
            title="Find something to watch"
            description="Search public-domain, open-license and your own library titles, then share one with the room."
          />
        )}
        {s.status === "loading" && (
          <div
            className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground"
            role="status"
          >
            <Spinner /> Searching…
          </div>
        )}
        {s.status === "error" && (
          <div role="alert" className="space-y-3 rounded-xl bg-destructive/10 p-4 text-sm">
            <p className="flex items-start gap-2">
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0 text-destructive"
                aria-hidden="true"
              />
              {s.error}
            </p>
            <Button size="sm" variant="outline" onClick={s.retry}>
              Try again
            </Button>
          </div>
        )}
        {s.status === "success" && s.results.length === 0 && (
          <EmptyState
            icon={Search}
            title={`No results for “${s.query}”`}
            description="Try a different title. Only legally shareable titles are listed."
          />
        )}
        {s.status === "success" && s.results.length > 0 && (
          <>
            {s.partial && (
              <p
                role="status"
                className="mb-2 rounded-lg bg-warning/10 px-3 py-2 text-xs text-warning"
              >
                Some sources didn't respond, so these results may be incomplete.
              </p>
            )}
            <ul className="grid grid-cols-2 gap-3" aria-label="Search results">
              {s.results.map((item) => (
                <MediaCard key={item.id} item={item} onOpen={setSelected} />
              ))}
            </ul>
            {s.hasMore && (
              <div className="mt-3 flex justify-center">
                <Button variant="outline" size="sm" onClick={s.loadMore} loading={s.loadingMore}>
                  Load more
                </Button>
              </div>
            )}
          </>
        )}
      </div>

      <MediaDetailsModal
        item={selected}
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        canShare={canShare}
        onShare={share}
        service={service}
      />
    </Sidebar>
  );
}

export default MediaSection;
