// "My library" adapter: media YOU own or have rights to, described in a JSON catalogue file you control.
// Nothing is discovered from anywhere else: only what you list is searchable and shareable.
//
//   MEDIA_LIBRARY_FILE   path to the catalogue (required for this provider to be active)
//
// Catalogue format (see backend/examples/media-library.example.json):
//   { "items": [ { "id": "my-film", "title": "...", "description": "...", "year": 2021, "type": "movie"|"tv",
//                  "poster": "https://...", "license": "Own work",
//                  "sources": [ { "label": "1080p", "url": "https://media.example.com/my-film.mp4",
//                                 "basis": "user-owned"|"public-domain"|"open-license"|"licensed",
//                                 "licenseUrl": "https://...", "attribution": "..." } ] } ] }
//
// The hosts of your source URLs are added to the direct-playback allowlist automatically (https only,
// no query strings: they often carry credentials and the URL is visible to everyone in the room).
import fs from "node:fs";
import { AUTHORIZATION_BASES, MEDIA_TYPES } from "../contract.js";

const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,100}$/;

function validate(catalogue) {
  if (!catalogue || !Array.isArray(catalogue.items)) throw Object.assign(new Error("catalogue needs an items array"), { code: "BAD_CATALOGUE" });
  const seen = new Set();
  for (const [n, it] of catalogue.items.entries()) {
    if (!ID_RE.test(String(it?.id))) throw Object.assign(new Error(`item ${n}: invalid id`), { code: "BAD_CATALOGUE" });
    if (seen.has(it.id)) throw Object.assign(new Error(`duplicate item id ${it.id}`), { code: "BAD_CATALOGUE" });
    seen.add(it.id);
    if (typeof it.title !== "string" || !it.title.trim()) throw Object.assign(new Error(`item ${it.id}: title required`), { code: "BAD_CATALOGUE" });
    if (it.type !== undefined && !MEDIA_TYPES.includes(it.type)) throw Object.assign(new Error(`item ${it.id}: type must be movie or tv`), { code: "BAD_CATALOGUE" });
    for (const s of it.sources || []) {
      if (!AUTHORIZATION_BASES.includes(s?.basis)) throw Object.assign(new Error(`item ${it.id}: every source needs a valid basis`), { code: "BAD_CATALOGUE" });
    }
  }
  return catalogue.items;
}

export default {
  requiredEnv: ["MEDIA_LIBRARY_FILE"],
  optionalEnv: [],
  capabilities: { search: true, details: true, streams: true, mediaTypes: ["movie", "tv"] },
  playbackHosts: [],

  create({ env }) {
    const items = validate(JSON.parse(fs.readFileSync(env.MEDIA_LIBRARY_FILE, "utf8")));
    const byId = new Map(items.map((i) => [i.id, i]));
    const toRaw = (i) => ({ mediaId: i.id, title: i.title, description: i.description, year: i.year, posterUrl: i.poster, mediaType: i.type || "movie", license: i.license });
    return {
      async search(query, { type = "all", page = 1, limit = 20 } = {}) {
        const q = String(query).toLowerCase();
        const hits = items.filter((i) => (type === "all" || (i.type || "movie") === type) && `${i.title} ${i.description || ""}`.toLowerCase().includes(q));
        const start = (page - 1) * limit;
        return { items: hits.slice(start, start + limit).map(toRaw), hasMore: hits.length > start + limit };
      },
      async getDetails(mediaId) {
        const i = byId.get(mediaId);
        return i ? toRaw(i) : null;
      },
      async getStreams(mediaId) {
        const i = byId.get(mediaId);
        return (i?.sources || []).map((s, n) => ({
          id: `src-${n}`, label: s.label, playbackUrl: s.url, quality: s.quality, mimeType: s.mimeType,
          authorization: { basis: s.basis, license: s.license || i.license, licenseUrl: s.licenseUrl, attribution: s.attribution },
        }));
      },
      playbackHosts() {
        const hosts = new Set();
        for (const i of items) for (const s of i.sources || []) { try { hosts.add(new URL(s.url).hostname.toLowerCase()); } catch { /* ignored: normaliser drops the source */ } }
        return [...hosts];
      },
    };
  },
};
