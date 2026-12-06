import { useEffect, useState } from "react";
import { AlertTriangle, ExternalLink, Film, Share2, ShieldCheck } from "lucide-react";
import { Modal } from "../Modal";
import { Button } from "../Buttons/Button";
import { Spinner } from "../Loader";
import { EmptyState } from "../EmptyState";
import mediaService from "../../services/mediaService";

const BASIS_LABEL = {
  "public-domain": "Public domain",
  "open-license": "Open license",
  "user-owned": "Owned by the library's owner",
  licensed: "Licensed",
};

/**
 * Details for one title + its AUTHORIZED sources. Sharing a source with the room is offered only to people
 * who can control playback (the server enforces this too); everyone else can still read the details.
 */
export function MediaDetailsModal({
  item,
  open,
  onClose,
  canShare,
  onShare,
  service = mediaService,
}) {
  const [state, setState] = useState({ status: "loading", details: null, sources: [], error: "" });

  useEffect(() => {
    if (!open || !item) return undefined;
    const ctl = new AbortController();
    setState({ status: "loading", details: null, sources: [], error: "" });
    Promise.all([
      service.details(item.providerId, item.mediaId, { signal: ctl.signal }),
      service.sources(item.providerId, item.mediaId, { signal: ctl.signal }),
    ])
      .then(([details, sources]) => {
        if (!ctl.signal.aborted) setState({ status: "ready", details, sources, error: "" });
      })
      .catch((err) => {
        if (ctl.signal.aborted) return;
        setState({
          status: "error",
          details: null,
          sources: [],
          error: err?.message || "Couldn't load this title.",
        });
      });
    return () => ctl.abort();
  }, [open, item, service]);

  if (!open || !item) return null;
  const d = state.details || item; // show what we already have while details load

  return (
    <Modal open onClose={onClose} title={item.title} className="max-w-2xl">
      <div className="flex gap-4">
        <div className="hidden w-32 shrink-0 sm:block">
          {item.posterUrl ? (
            <img
              src={item.posterUrl}
              alt={`Poster for ${item.title}`}
              referrerPolicy="no-referrer"
              className="aspect-[2/3] w-full rounded-lg object-cover"
            />
          ) : (
            <div className="flex aspect-[2/3] w-full items-center justify-center rounded-lg bg-white/[0.04]">
              <Film className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
            </div>
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          <p className="text-xs uppercase tracking-widest text-muted-foreground">
            {item.mediaType === "tv" ? "TV show" : "Movie"} · {d.releaseYear || "Year unknown"}
          </p>
          <p className="max-h-40 overflow-y-auto text-sm text-muted-foreground">
            {d.description || "No description available."}
          </p>
        </div>
      </div>

      <h4 className="mb-2 mt-5 flex items-center gap-1.5 text-sm font-semibold">
        <ShieldCheck className="h-4 w-4 text-[oklch(0.7_0.17_155)]" aria-hidden="true" />
        Authorized sources
      </h4>

      {state.status === "loading" && (
        <div className="flex items-center gap-2 py-4 text-sm text-muted-foreground" role="status">
          <Spinner /> Loading sources…
        </div>
      )}
      {state.status === "error" && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg bg-destructive/10 p-3 text-sm"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden="true" />
          {state.error}
        </div>
      )}
      {state.status === "ready" && state.sources.length === 0 && (
        <EmptyState
          title="No authorized source for this title"
          description="This catalogue lists it, but offers no legal, playable source here."
        />
      )}
      {state.status === "ready" && state.sources.length > 0 && (
        <ul className="space-y-2" aria-label="Sources">
          {state.sources.map((s) => (
            <li
              key={s.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-3"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{s.label}</p>
                <p className="text-xs text-muted-foreground">
                  {BASIS_LABEL[s.authorization?.basis] || "Authorized"}
                  {s.authorization?.license ? ` · ${s.authorization.license}` : ""}
                  {s.authorization?.attribution ? ` · ${s.authorization.attribution}` : ""}
                </p>
                {s.authorization?.licenseUrl && (
                  <a
                    href={s.authorization.licenseUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-primary underline-offset-2 hover:underline"
                  >
                    License <ExternalLink className="h-3 w-3" aria-hidden="true" />
                  </a>
                )}
              </div>
              <Button
                size="sm"
                disabled={!canShare}
                onClick={() => onShare(s, state.details || item)}
                aria-label={`Share ${s.label} with the room`}
              >
                <Share2 className="h-4 w-4" aria-hidden="true" /> Share with room
              </Button>
            </li>
          ))}
        </ul>
      )}
      {!canShare && state.status === "ready" && state.sources.length > 0 && (
        <p className="mt-3 text-xs text-muted-foreground">
          Only the host and moderators can change what the room is watching.
        </p>
      )}
    </Modal>
  );
}

export default MediaDetailsModal;
