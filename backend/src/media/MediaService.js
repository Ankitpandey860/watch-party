import { AppError, ERROR_CODES } from "../constants/errors.js";
import { MEDIA_TYPES } from "./contract.js";
import { isValidMediaId, normalizeItem, normalizeSource, PROVIDER_ID_RE } from "./normalize.js";

const MAX_QUERY = 100;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 40;
const MAX_PAGE = 50;
const MAX_SOURCES = 12;

/**
 * Movie/TV discovery use-cases. THE ONLY collaborator is a ProviderRegistry: this class never imports or
 * names an individual provider, so providers can be added, removed, enabled or disabled without touching it.
 * It validates input, fans out through the registry, normalises every answer into the standard shape, merges,
 * and reports per-provider outcomes so the UI can say "Internet Archive is unavailable" while still showing
 * results from the others.
 */
export class MediaService {
  /**
   * @param {{ registry: import("./ProviderRegistry.js").ProviderRegistry, cacheTtlMs?: number, now?: Function }} deps
   */
  constructor({ registry, cacheTtlMs = 60_000, now = Date.now }) {
    this.registry = registry;
    this.cacheTtlMs = cacheTtlMs;
    this.now = now;
    this.cache = new Map(); // key -> { at, value }
  }

  providers() {
    return this.registry.list();
  }

  /**
   * @param {{ query: unknown, type?: unknown, page?: unknown, limit?: unknown, providers?: unknown }} input
   * @returns {Promise<{ query: string, page: number, results: object[], providers: object[], partial: boolean }>}
   */
  async search(input = {}) {
    const query = this.#query(input.query);
    const type = this.#type(input.type);
    const page = this.#int(input.page, 1, 1, MAX_PAGE, "page");
    const limit = this.#int(input.limit, DEFAULT_LIMIT, 1, MAX_LIMIT, "limit");
    const ids = this.#providerFilter(input.providers);

    const key = JSON.stringify([query.toLowerCase(), type, page, limit, ids, this.registry.enabled().map((e) => e.id)]);
    const hit = this.cache.get(key);
    if (hit && this.now() - hit.at < this.cacheTtlMs) return hit.value;

    const outcomes = await this.registry.invokeAll("search", [query], { ids, extra: { type, page, limit } });
    const names = new Map(this.registry.list().map((p) => [p.id, p.displayName]));

    const results = [];
    const providers = [];
    for (const o of outcomes) {
      if (!o.ok) { providers.push({ id: o.providerId, displayName: names.get(o.providerId) || o.providerId, ok: false, error: o.error.code, count: 0, ms: o.ms }); continue; }
      const raw = Array.isArray(o.value?.items) ? o.value.items : [];
      const items = raw.map((r) => normalizeItem(r, o.providerId)).filter(Boolean).filter((i) => type === "all" || i.mediaType === type).slice(0, limit);
      results.push(...items);
      providers.push({ id: o.providerId, displayName: names.get(o.providerId) || o.providerId, ok: true, count: items.length, hasMore: Boolean(o.value?.hasMore), ms: o.ms });
    }
    if (providers.length > 0 && providers.every((p) => !p.ok)) {
      throw new AppError(ERROR_CODES.MEDIA_UNAVAILABLE, "Movie search is unavailable right now. Please try again shortly.", 503, { providers });
    }
    const value = { query, page, results, providers, partial: providers.some((p) => !p.ok) };
    if (!value.partial) this.#remember(key, value); // never cache a degraded answer
    return value;
  }

  /** @returns {Promise<object>} a MediaItem */
  async getDetails(providerId, mediaId) {
    this.#target(providerId, mediaId);
    const o = await this.registry.invoke(providerId, "getDetails", [mediaId]);
    if (!o.ok) throw this.#failure(o);
    const item = normalizeItem(o.value, providerId);
    if (!item || item.mediaId !== mediaId) throw new AppError(ERROR_CODES.MEDIA_NOT_FOUND, "That title isn't available.", 404);
    return item;
  }

  /** Authorized, playable sources for a title. Sources without an authorization basis are dropped centrally. */
  async getSources(providerId, mediaId) {
    this.#target(providerId, mediaId);
    const o = await this.registry.invoke(providerId, "getStreams", [mediaId]);
    if (!o.ok) throw this.#failure(o);
    const raw = Array.isArray(o.value) ? o.value : [];
    return raw.map((s, i) => normalizeSource(s, providerId, i)).filter(Boolean).slice(0, MAX_SOURCES);
  }

  // ---- validation ----------------------------------------------------------------------------
  #query(q) {
    if (typeof q !== "string") throw this.#bad("Enter something to search for.");
    const s = q.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
    if (!s) throw this.#bad("Enter something to search for.");
    if (s.length > MAX_QUERY) throw this.#bad(`Search text must be ${MAX_QUERY} characters or fewer.`);
    return s;
  }

  #type(t) {
    if (t === undefined || t === null || t === "") return "all";
    if (t === "all" || MEDIA_TYPES.includes(t)) return t;
    throw this.#bad("type must be movie, tv or all.");
  }

  #int(v, dflt, min, max, name) {
    if (v === undefined || v === null || v === "") return dflt;
    const n = typeof v === "string" && /^\d{1,4}$/.test(v) ? Number(v) : v;
    if (!Number.isInteger(n) || n < min || n > max) throw this.#bad(`${name} must be a whole number from ${min} to ${max}.`);
    return n;
  }

  #providerFilter(p) {
    if (p === undefined || p === null || p === "") return undefined;
    const list = (Array.isArray(p) ? p : typeof p === "string" ? p.split(",") : null);
    if (!list || list.length === 0 || list.length > 20 || list.some((x) => typeof x !== "string" || !PROVIDER_ID_RE.test(x))) throw this.#bad("providers must be a comma-separated list of provider ids.");
    return [...new Set(list)].sort();
  }

  #target(providerId, mediaId) {
    if (typeof providerId !== "string" || !PROVIDER_ID_RE.test(providerId) || !isValidMediaId(mediaId)) throw this.#bad("That isn't a valid title reference.");
    if (!this.registry.has(providerId)) throw new AppError(ERROR_CODES.MEDIA_NOT_FOUND, "That source doesn't exist.", 404);
  }

  #bad(message) { return new AppError(ERROR_CODES.INVALID_PAYLOAD, message, 400); }

  #failure(outcome) {
    const code = outcome.error.code;
    if (code === "NOT_REGISTERED") return new AppError(ERROR_CODES.MEDIA_NOT_FOUND, "That source doesn't exist.", 404);
    if (code === "DISABLED") return new AppError(ERROR_CODES.MEDIA_NOT_FOUND, "That source is turned off.", 404);
    if (code === "UNSUPPORTED") return new AppError(ERROR_CODES.UNSUPPORTED_MEDIA, "That source doesn't offer this.", 400);
    return new AppError(ERROR_CODES.MEDIA_UNAVAILABLE, "That source is unavailable right now. Please try again shortly.", 503, { provider: outcome.providerId, reason: code });
  }

  #remember(key, value) {
    if (this.cache.size >= 200) this.cache.delete(this.cache.keys().next().value);
    this.cache.set(key, { at: this.now(), value });
  }
}
