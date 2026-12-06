import { useCallback, useEffect, useRef, useState } from "react";
import mediaService from "../services/mediaService";

/**
 * Search state for the Movies section: idle | loading | success | error, plus "load more" paging.
 * A newer search (or unmount) aborts the one in flight, so a slow earlier answer can never overwrite a
 * newer one. Failures keep a user-facing message and never a stack or provider detail.
 */
export function useMediaSearch({ service = mediaService } = {}) {
  const [state, setState] = useState({
    status: "idle",
    query: "",
    type: "all",
    results: [],
    providers: [],
    partial: false,
    page: 1,
    hasMore: false,
    error: "",
    loadingMore: false,
  });
  const controller = useRef(null);
  const latest = useRef(state);
  latest.current = state;

  useEffect(() => () => controller.current?.abort(), []);

  const run = useCallback(
    async ({ query, type, page }) => {
      controller.current?.abort();
      const ctl = new AbortController();
      controller.current = ctl;
      try {
        const data = await service.search({ query, type, page }, { signal: ctl.signal });
        if (ctl.signal.aborted) return;
        setState((s) => ({
          ...s,
          status: "success",
          query,
          type,
          page,
          results: page > 1 ? [...s.results, ...data.results] : data.results,
          providers: data.providers || [],
          partial: Boolean(data.partial),
          hasMore: (data.providers || []).some((p) => p.hasMore),
          error: "",
          loadingMore: false,
        }));
      } catch (err) {
        if (ctl.signal.aborted || err?.code === "ERR_CANCELED" || err?.name === "CanceledError")
          return;
        setState((s) => ({
          ...s,
          status: page > 1 ? s.status : "error",
          error:
            err?.code === "RATE_LIMITED"
              ? "You're searching too fast. Try again in a moment."
              : err?.message || "Search failed. Please try again.",
          loadingMore: false,
        }));
      }
    },
    [service],
  );

  const search = useCallback(
    (query, type = "all") => {
      const q = String(query || "").trim();
      if (!q) return;
      setState((s) => ({ ...s, status: "loading", query: q, type, error: "", results: [] }));
      return run({ query: q, type, page: 1 });
    },
    [run],
  );

  const loadMore = useCallback(() => {
    const s = latest.current;
    if (s.status !== "success" || !s.hasMore || s.loadingMore) return undefined;
    setState((p) => ({ ...p, loadingMore: true }));
    return run({ query: s.query, type: s.type, page: s.page + 1 });
  }, [run]);

  const retry = useCallback(() => search(latest.current.query, latest.current.type), [search]);

  return { ...state, search, loadMore, retry };
}

export default useMediaSearch;
