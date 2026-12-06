// Fake media providers + fake Internet Archive for tests. No network.
import { ProviderRegistry } from "../../src/media/ProviderRegistry.js";
import { MediaService } from "../../src/media/MediaService.js";

export const silentLogger = { warn() {}, info() {}, error() {} };

/** Builds an adapter module from simple behaviour. */
export function fakeAdapter({ items = [], sources = [], requiredEnv = [], optionalEnv = [], caps = {}, create, onCall } = {}) {
  return {
    requiredEnv, optionalEnv,
    capabilities: { search: true, details: true, streams: true, mediaTypes: ["movie", "tv"], ...caps },
    playbackHosts: [],
    create: create || (() => ({
      async search(q, o) { onCall?.("search", q, o); return { items: items.filter((i) => i.title.toLowerCase().includes(q.toLowerCase())) }; },
      async getDetails(id, o) { onCall?.("getDetails", id, o); return items.find((i) => i.mediaId === id) || null; },
      async getStreams(id, o) { onCall?.("getStreams", id, o); return sources; },
    })),
  };
}

export const entry = (id, adapter, extra = {}) => ({ adapter, config: { id, displayName: `Provider ${id}`, ...extra } });

export const SRC = { label: "HD", playbackUrl: "https://media.example.test/film.mp4", authorization: { basis: "public-domain", license: "PD" } };

export function makeRegistry(entries = [], opts = {}) {
  const registry = new ProviderRegistry({ env: {}, logger: silentLogger, timeoutMs: 200, ...opts });
  for (const e of entries) registry.register(e);
  return registry;
}
export const makeService = (registry, opts = {}) => new MediaService({ registry, cacheTtlMs: 0, ...opts });

/** A tiny fake of archive.org's two JSON endpoints. */
export function fakeArchiveFetch(state = {}) {
  const calls = [];
  const docs = state.docs ?? [
    { identifier: "night_of_the_living_dead", title: "Night of the Living Dead", description: ["<p>A <b>classic</b> &amp; scary film</p>"], year: "1968", licenseurl: "http://creativecommons.org/publicdomain/mark/1.0/", mediatype: "movies", collection: ["feature_films"] },
    { identifier: "weird id!", title: "Bad id", mediatype: "movies" },
  ];
  const metadata = state.metadata ?? {
    night_of_the_living_dead: {
      metadata: { identifier: "night_of_the_living_dead", mediatype: "movies", title: "Night of the Living Dead", description: "x", date: "1968-10-01", collection: ["feature_films"] },
      files: [
        { name: "night.ogv", format: "Ogg Video", source: "derivative", size: "300000000" },
        { name: "night_512kb.mp4", format: "512Kb MPEG4", source: "derivative", size: "120000000" },
        { name: "night.mp4", format: "h.264", source: "original", size: "900000000" },
        { name: "night_meta.xml", format: "Metadata", source: "original" },
        { name: "sub dir/clip.webm", format: "WebM", source: "derivative", size: "5000000" },
      ],
    },
    lent_book: { metadata: { identifier: "lent_book", mediatype: "movies", title: "Lent", "access-restricted-item": "true", collection: ["feature_films"] }, files: [{ name: "a.mp4", format: "MPEG4" }] },
    not_open: { metadata: { identifier: "not_open", mediatype: "movies", title: "Unknown rights", collection: ["some_other_collection"] }, files: [{ name: "a.mp4", format: "MPEG4" }] },
    a_book: { metadata: { identifier: "a_book", mediatype: "texts", title: "Book", collection: ["feature_films"] }, files: [] },
  };
  const impl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (state.fail) throw Object.assign(new Error("net down"), { code: "ECONNRESET" });
    const u = new URL(url);
    if (u.pathname === "/advancedsearch.php") return new Response(JSON.stringify({ response: { numFound: state.numFound ?? docs.length, start: 0, docs } }), { status: state.status ?? 200 });
    const m = /^\/metadata\/(.+)$/.exec(u.pathname);
    if (m) { const body = metadata[decodeURIComponent(m[1])]; return body ? new Response(JSON.stringify(body)) : new Response("{}", { status: 200 }); }
    return new Response("nope", { status: 404 });
  };
  impl.calls = calls;
  return impl;
}
