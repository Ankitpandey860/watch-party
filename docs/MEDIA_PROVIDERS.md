# Media discovery: providers and how to add or remove one

The **Movies** section lets people search, read details, see *authorized* sources and share one with the room.
Which catalogues exist is decided in **one small file**; nothing else knows individual providers by name.

> Only legal sources: public-domain, openly licensed, or media you own / are licensed to share. There is no
> torrent discovery and no DRM or access-control bypass. The normaliser **drops any source that does not
> declare an authorization basis**, whatever an adapter returns.

## Two registries (do not confuse them)
| Registry | Question it answers | Where |
|---|---|---|
| **Playback** providers | "How is a link played in the room?" (YouTube, Vimeo, Twitch, Netflix, `direct`) | `backend/src/providers/`, `frontend/src/providers/` |
| **Media discovery** providers | "Where do I find titles and their authorized sources?" | `backend/src/media/` (this document) |

Sharing a discovered source to the room is just the existing `change_video` event with the source's
`playbackUrl`, played by the `direct` playback provider (an HTML5 `<video>`). Room logic is untouched.

## Architecture
```
 HTTP  /api/media/*  ─►  mediaRoutes.js (thin: parse → call → JSON)
                              │
                         MediaService   ── validates input, normalises output, caches, maps failures
                              │   (talks ONLY to the registry)
                       ProviderRegistry ── registers adapters, enable/disable, priority, duplicate refusal,
                              │            env isolation, per-call timeout + abort, never throws
              ┌───────────────┴───────────────┐
      internetArchive.js               userLibrary.js            ← adapters (the only provider-specific code)
```
* `contract.js` – the adapter contract and validators. `normalize.js` – the standardized shapes.
* `providers.manifest.js` – **the single registration + configuration file**.
* A source-level test fails if `MediaService`, the routes, the registry, the normaliser or the contract import or name a concrete provider.

### Adapter contract
An adapter module default-exports:
```js
export default {
  requiredEnv: ["MY_API_KEY"],          // provider inactive ("unconfigured") until all are set
  optionalEnv: ["MY_REGION"],
  capabilities: { search: true, details: true, streams: true, mediaTypes: ["movie", "tv"] },
  playbackHosts: ["files.example.com"], // hosts its sources are served from (allowlist for direct playback)
  create({ env, fetch, logger }) {      // `env` holds ONLY the variables declared above
    return {
      async search(query, { page, limit, type, signal }) { return { items: [/* raw items */], hasMore: false }; },
      async getDetails(mediaId, { signal }) { return /* raw item, or null if unknown */; },
      async getStreams(mediaId, { signal }) { return [/* raw sources, authorized only */]; },
    };
  },
};
```
Pass `signal` to `fetch` so a timeout actually cancels the request.

### Standardized responses
`MediaItem`: `{ id: "provider:mediaId", providerId, mediaId, title, description, posterUrl, releaseYear, mediaType: "movie"|"tv" }`

`MediaSource`: `{ id, label, playbackUrl (https only), authorization: { basis, license?, licenseUrl?, attribution? }, quality?, mimeType? }`
with `basis` ∈ `public-domain | open-license | user-owned | licensed`.

HTML is stripped from text, URLs must be `https` without credentials, lengths are capped, malformed items are dropped.

### Failure isolation
Each provider call has its own timeout (`MEDIA_PROVIDER_TIMEOUT_MS`, default 6000) and an `AbortSignal`. A provider that
throws, hangs, returns garbage or fails to initialise is reported in `providers[]` (`ok:false`, a short safe code such as
`TIMEOUT`) while the others still answer (`partial: true`). Only if **every** queried provider fails does the API return
`503 MEDIA_UNAVAILABLE`. Provider error text is never sent to clients. A provider that failed to initialise is retried after 30 s.

## How to ADD a provider (example: a "Demo" catalogue)
1. Create `backend/src/media/providers/demo.js`:
```js
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export default {
  requiredEnv: ["DEMO_BASE_URL"],
  optionalEnv: [],
  capabilities: { search: true, details: true, streams: true, mediaTypes: ["movie"] },
  playbackHosts: ["media.demo.example"],
  create({ env, fetch }) {
    const base = env.DEMO_BASE_URL;
    const get = async (path, signal) => {
      const res = await fetch(`${base}${path}`, { signal });
      if (!res.ok) throw Object.assign(new Error("upstream"), { code: `HTTP_${res.status}` });
      return res.json();
    };
    return {
      search: async (q, { signal }) => ({ items: (await get(`/search?q=${encodeURIComponent(q)}`, signal)).films }),
      getDetails: async (id, { signal }) => (ID_RE.test(id) ? get(`/films/${id}`, signal) : null),
      getStreams: async (id, { signal }) => [{
        label: "720p", playbackUrl: `https://media.demo.example/${id}.mp4`,
        authorization: { basis: "open-license", license: "CC BY 4.0", licenseUrl: "https://creativecommons.org/licenses/by/4.0/" },
      }],
    };
  },
};
```
2. In `backend/src/media/providers.manifest.js` add **two lines**:
```js
import demo from "./providers/demo.js";
...
{ adapter: demo, config: { id: "demo", displayName: "Demo catalogue", enabled: true, priority: 30 } },
```
3. Set `DEMO_BASE_URL` in the environment. Done. No change to `MediaService`, controllers, routes, room logic or the frontend.

## How to REMOVE a provider
Delete its entry (and optionally its adapter file) from `providers.manifest.js`. Searches simply stop including it;
its details/sources routes return 404 `MEDIA_NOT_FOUND`.

## How to ENABLE / DISABLE
* Permanently: `enabled: true|false` in the manifest entry.
* At deploy time without code changes: `MEDIA_PROVIDERS=internet_archive,my_library` (only these are enabled) and/or
  `MEDIA_PROVIDERS_DISABLED=my_library`.
* At runtime in code or tests: `registry.setEnabled(id, bool)`, `registry.register(entry)`, `registry.unregister(id)`.

## Shipped adapters
| id | What | Config | Tested |
|---|---|---|---|
| `internet_archive` | Films in the Internet Archive's public-domain/open collections (default `feature_films`, `silent_films`, `prelinger`). Never offers items marked `access-restricted-item` (lending). | `IA_COLLECTIONS` (optional) | **With a fake `fetch` only.** archive.org was not reachable from the build environment, so the live API was never called; verify against the live service before relying on it. |
| `my_library` | A JSON catalogue of media **you own or may share** (example: `backend/examples/media-library.example.json`). Hosts of its source URLs are added to the direct-playback allowlist. | `MEDIA_LIBRARY_FILE` (required) | Temp catalogue files in tests. |

## The `direct` playback provider and its allowlist
A source plays in an HTML5 `<video>` only if its URL is `https`, ends in `.mp4/.m4v/.webm/.ogv`, has no credentials,
custom port, query string or fragment, and its host is **allowlisted**: the union of `playbackHosts` from enabled media
providers and `DIRECT_MEDIA_HOSTS`. The server never fetches the URL; viewers' browsers do. The frontend pre-validates
the structure; the server makes the final host decision.

## Testing a provider
`backend/tests/_helpers/mediaFakes.js` (`fakeAdapter`, `entry`, `fakeArchiveFetch`) builds mock providers; see
`media-registry.test.js` (registration, enable/disable, add/remove, normalisation, isolation), `media-adapters.test.js`
and `media-api.test.js`.
