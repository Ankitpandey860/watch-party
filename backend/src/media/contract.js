/**
 * The MediaProvider contract: the ONLY thing the rest of the application knows about a movie/TV source.
 *
 * A provider adapter is a plain object that implements (every method is async):
 *
 *   search(query, options)   -> { items: RawMediaItem[], hasMore?: boolean }
 *   getDetails(mediaId, o)   -> RawMediaItem | null            (null = not found / not authorized)
 *   getStreams(mediaId, o)   -> RawMediaSource[]               (ONLY sources the provider is authorized to offer)
 *
 * `options` always contains `{ signal }` (an AbortSignal that fires on timeout; pass it to fetch) and, for
 * search, `{ type: "movie"|"tv"|"all", page, limit }`. Methods a provider cannot support are simply omitted
 * and declared in `capabilities`; the registry reports "unsupported" instead of calling them.
 *
 * Adapters may return loosely-shaped data. EVERYTHING is passed through normalize.js before it reaches a
 * route or the UI, so all providers look identical to the outside (see MediaItem / MediaSource there).
 *
 * An adapter MODULE (what a file in providers/ exports) is a descriptor:
 *
 *   {
 *     requiredEnv: string[],            // environment variables that must be set, or the provider is "unconfigured"
 *     optionalEnv?: string[],           // variables it may read (the registry hands over ONLY requiredEnv + optionalEnv)
 *     capabilities: { search, details, streams, mediaTypes: ("movie"|"tv")[] },
 *     create({ env, fetch, logger }) -> MediaProvider      // initialisation; may throw (isolated by the registry)
 *   }
 */

export const MEDIA_TYPES = Object.freeze(["movie", "tv"]);
export const METHODS = Object.freeze(["search", "getDetails", "getStreams"]);

/** Why a source may be offered. A source without one of these bases is dropped, never shown. */
export const AUTHORIZATION_BASES = Object.freeze(["public-domain", "open-license", "user-owned", "licensed"]);

export class ProviderContractError extends Error {
  constructor(message) { super(message); this.name = "ProviderContractError"; this.code = "PROVIDER_CONTRACT"; }
}

/** Throws unless `module` is a valid adapter descriptor. */
export function assertAdapterModule(module, id = "provider") {
  if (!module || typeof module !== "object") throw new ProviderContractError(`${id}: adapter module must be an object`);
  if (typeof module.create !== "function") throw new ProviderContractError(`${id}: adapter must export create()`);
  if (!Array.isArray(module.requiredEnv)) throw new ProviderContractError(`${id}: adapter must export requiredEnv (an array, possibly empty)`);
  const caps = module.capabilities;
  if (!caps || typeof caps !== "object") throw new ProviderContractError(`${id}: adapter must export capabilities`);
  if (!Array.isArray(caps.mediaTypes) || caps.mediaTypes.some((t) => !MEDIA_TYPES.includes(t))) {
    throw new ProviderContractError(`${id}: capabilities.mediaTypes must be a subset of ${MEDIA_TYPES.join(", ")}`);
  }
}

/** Throws unless the object returned by create() implements what its capabilities promise. */
export function assertProviderInstance(instance, capabilities, id = "provider") {
  if (!instance || typeof instance !== "object") throw new ProviderContractError(`${id}: create() must return an object`);
  const need = { search: "search", details: "getDetails", streams: "getStreams" };
  for (const [cap, method] of Object.entries(need)) {
    if (capabilities[cap] && typeof instance[method] !== "function") {
      throw new ProviderContractError(`${id}: declares capability "${cap}" but does not implement ${method}()`);
    }
  }
}
