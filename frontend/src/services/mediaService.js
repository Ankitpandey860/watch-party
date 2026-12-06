import api from "./api";

// Movies / TV discovery (see backend/src/routes/mediaRoutes.js). The UI never knows which sources exist:
// it renders whatever these endpoints return, so adding or removing a source needs no frontend change.
export const mediaService = {
  // GET /media/providers -> { providers: [{ id, displayName, status, available, capabilities }] }
  async providers({ signal } = {}) {
    const { data } = await api.get("/media/providers", { signal });
    return data.providers;
  },

  // GET /media/search -> { query, page, results: MediaItem[], providers: [...], partial }
  async search({ query, type, page, providers }, { signal } = {}) {
    const params = { q: query };
    if (type && type !== "all") params.type = type;
    if (page && page > 1) params.page = page;
    if (providers?.length) params.providers = providers.join(",");
    const { data } = await api.get("/media/search", { params, signal });
    return data;
  },

  // GET /media/:provider/:id -> { item }
  async details(providerId, mediaId, { signal } = {}) {
    const { data } = await api.get(
      `/media/${encodeURIComponent(providerId)}/${encodeURIComponent(mediaId)}`,
      { signal },
    );
    return data.item;
  },

  // GET /media/:provider/:id/sources -> { sources: [{ id, label, playbackUrl, authorization, quality?, mimeType? }] }
  async sources(providerId, mediaId, { signal } = {}) {
    const { data } = await api.get(
      `/media/${encodeURIComponent(providerId)}/${encodeURIComponent(mediaId)}/sources`,
      { signal },
    );
    return data.sources;
  },
};

export default mediaService;
