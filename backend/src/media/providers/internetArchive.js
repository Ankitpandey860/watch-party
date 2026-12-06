// Internet Archive adapter: openly accessible films from the Archive's public-domain / openly licensed
// collections. Uses only the Archive's public JSON APIs (no key). It never touches items marked
// access-restricted (lending/borrow), and every source it offers carries an authorization basis.
//
// Optional environment:
//   IA_COLLECTIONS   comma list of Archive collections to search (default: feature_films,silent_films,prelinger)
const DEFAULT_COLLECTIONS = ["feature_films", "silent_films", "prelinger"];
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/;
const COLLECTION_RE = /^[a-z0-9][a-z0-9_-]{0,60}$/i;
const FILE_RE = /\.(mp4|m4v|webm|ogv)$/i;
const MIME = { mp4: "video/mp4", m4v: "video/mp4", webm: "video/webm", ogv: "video/ogg" };
const FIELDS = ["identifier", "title", "description", "year", "date", "licenseurl", "mediatype", "collection"];

/** Lucene-safe search terms: letters/digits only, at most 8 words. */
export function searchTerms(query) {
  return String(query).replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean).slice(0, 8);
}

const first = (v) => (Array.isArray(v) ? v[0] : v);
const asList = (v) => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);

function licenseBasis(licenseUrl, inPublicCollection) {
  const url = typeof licenseUrl === "string" ? licenseUrl : "";
  if (/publicdomain|\/zero\/|\/mark\//i.test(url)) return { basis: "public-domain", licenseUrl: url, license: "Public domain / CC0" };
  if (/creativecommons\.org\/licenses\//i.test(url)) return { basis: "open-license", licenseUrl: url, license: "Creative Commons" };
  if (inPublicCollection) return { basis: "public-domain", license: "Public-domain collection (as classified by the Internet Archive)" };
  return null; // no verifiable basis: not offered
}

export default {
  requiredEnv: [],
  optionalEnv: ["IA_COLLECTIONS"],
  capabilities: { search: true, details: true, streams: true, mediaTypes: ["movie"] },
  playbackHosts: ["archive.org"], // files are served from archive.org and its ia*.us.archive.org download servers

  create({ env, fetch }) {
    const collections = (env.IA_COLLECTIONS ? env.IA_COLLECTIONS.split(",").map((s) => s.trim()).filter(Boolean) : DEFAULT_COLLECTIONS)
      .filter((c) => COLLECTION_RE.test(c));
    if (collections.length === 0) throw Object.assign(new Error("no valid collections"), { code: "BAD_CONFIG" });
    const publicCollections = new Set(collections);

    const getJson = async (url, signal) => {
      const res = await fetch(url, { signal, headers: { accept: "application/json" } });
      if (!res.ok) throw Object.assign(new Error("archive.org error"), { code: `HTTP_${res.status}` });
      return res.json();
    };
    const poster = (id) => `https://archive.org/services/img/${encodeURIComponent(id)}`;

    /** Authorization basis for an item's metadata, or null when it is not openly offered. */
    const basis = (m) => {
      if (String(first(m?.["access-restricted-item"])).toLowerCase() === "true") return null; // lending/borrow items are never offered
      const inPublic = asList(m?.collection).some((c) => publicCollections.has(c));
      return licenseBasis(first(m?.licenseurl), inPublic);
    };
    /** Item metadata, or null when it is not an openly accessible movie (restricted, wrong type, unknown id). */
    const metadata = async (mediaId, signal) => {
      if (!ID_RE.test(String(mediaId))) return null;
      const json = await getJson(`https://archive.org/metadata/${encodeURIComponent(mediaId)}`, signal);
      const m = json?.metadata;
      if (!m || first(m.mediatype) !== "movies" || json.is_dark || !basis(m)) return null;
      return json;
    };

    return {
      async search(query, { page = 1, limit = 20, signal } = {}) {
        const terms = searchTerms(query);
        if (terms.length === 0) return { items: [] };
        const textQ = `(title:(${terms.join(" AND ")}) OR subject:(${terms.join(" AND ")}))`;
        const colQ = collections.map((c) => `collection:${c}`).join(" OR ");
        const q = `${textQ} AND mediatype:movies AND (${colQ}) AND NOT access-restricted-item:true`;
        const params = new URLSearchParams({ q, rows: String(limit), page: String(page), output: "json" });
        for (const f of FIELDS) params.append("fl[]", f);
        params.append("sort[]", "downloads desc");
        const json = await getJson(`https://archive.org/advancedsearch.php?${params}`, signal);
        const docs = Array.isArray(json?.response?.docs) ? json.response.docs : [];
        const found = Number(json?.response?.numFound) || 0;
        return {
          hasMore: page * limit < found,
          items: docs.filter((d) => ID_RE.test(String(d?.identifier))).map((d) => ({
            mediaId: d.identifier, title: first(d.title), description: d.description, year: first(d.year), date: first(d.date),
            posterUrl: poster(d.identifier), mediaType: "movie",
            license: licenseBasis(first(d.licenseurl), true)?.license,
          })),
        };
      },

      async getDetails(mediaId, { signal } = {}) {
        const meta = await metadata(mediaId, signal);
        if (!meta) return null;
        const m = meta.metadata;
        return {
          mediaId, title: first(m.title), description: m.description, year: first(m.year), date: first(m.date),
          posterUrl: poster(mediaId), mediaType: "movie", license: basis(m)?.license,
        };
      },

      async getStreams(mediaId, { signal } = {}) {
        const meta = await metadata(mediaId, signal);
        if (!meta) return [];
        const authorization = basis(meta.metadata);
        if (!authorization) return [];
        const files = (Array.isArray(meta.files) ? meta.files : []).filter((f) => typeof f?.name === "string" && FILE_RE.test(f.name) && f.private !== "true");
        // Prefer the Archive's browser-friendly derivatives (MPEG4/h.264), smaller first within a format.
        files.sort((a, b) => Number(b.source === "derivative") - Number(a.source === "derivative") || Number(a.size || 0) - Number(b.size || 0));
        return files.slice(0, 6).map((f, i) => {
          const ext = f.name.split(".").pop().toLowerCase();
          const mb = Number(f.size) ? ` (${Math.max(1, Math.round(Number(f.size) / 1e6))} MB)` : "";
          return {
            id: `file-${i}`,
            label: `${f.format || ext.toUpperCase()}${mb}`,
            playbackUrl: `https://archive.org/download/${encodeURIComponent(mediaId)}/${f.name.split("/").map(encodeURIComponent).join("/")}`,
            mimeType: MIME[ext],
            authorization: { ...authorization, attribution: "Internet Archive" },
          };
        });
      },
    };
  },
};
