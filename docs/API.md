# HTTP API: media discovery

Base path `/api`. All media routes require a session cookie (a signed-in user **or** a guest identity); the usual
CSRF header (`X-Requested-With: watchparty`) applies. Responses are JSON. Errors use the app's standard shape:
`{ "error": { "code": "…", "message": "…" } }`.

Rate limit: `RL_MEDIA_PER_PRINCIPAL` requests/minute per user (default 60) → `429 RATE_LIMITED` with `retryAfterSeconds`.

| Method & path | Purpose |
|---|---|
| `GET /api/media/providers` | Configured discovery providers: `[{ id, displayName, status, available, capabilities }]`. `status` is `ready`, `idle`, `disabled`, `unconfigured` (missing env; names are never listed) or `failed`. |
| `GET /api/media/search?q=&type=&page=&limit=&providers=` | Search enabled providers in parallel. |
| `GET /api/media/:providerId/:mediaId` | Details for one title. |
| `GET /api/media/:providerId/:mediaId/sources` | Authorized sources for one title. |

### `GET /api/media/search`
| Param | Rules |
|---|---|
| `q` | required, 1–100 chars, control characters stripped |
| `type` | optional `movie` \| `tv` |
| `page` | optional integer ≥ 1 |
| `limit` | optional integer, capped by the service |
| `providers` | optional comma list of provider ids (lowercase, `a-z0-9_`) |

Response:
```json
{
  "query": "night", "page": 1,
  "results": [ { "id": "internet_archive:night_of_the_living_dead", "providerId": "internet_archive",
                 "mediaId": "night_of_the_living_dead", "title": "…", "description": "…",
                 "posterUrl": "https://…", "releaseYear": 1968, "mediaType": "movie" } ],
  "providers": [ { "id": "internet_archive", "ok": true, "hasMore": false }, { "id": "x", "ok": false, "error": "TIMEOUT" } ],
  "partial": true
}
```
`partial: true` means at least one provider failed or timed out; the rest still answered.

### `GET …/:providerId/:mediaId/sources`
```json
{ "sources": [ { "id": "internet_archive-0", "label": "MPEG4 (120 MB)",
                 "playbackUrl": "https://archive.org/download/…/film.mp4",
                 "authorization": { "basis": "public-domain", "license": "…", "licenseUrl": "https://…", "attribution": "Internet Archive" },
                 "quality": "…", "mimeType": "video/mp4" } ] }
```
Sources without an authorization basis, non-`https` URLs and URLs with credentials never appear.

### Errors
| Status | Code | When |
|---|---|---|
| 400 | `INVALID_PAYLOAD` | bad/missing query, paging, type, provider or media id |
| 401 | `UNAUTHENTICATED` | no valid session |
| 404 | `MEDIA_NOT_FOUND` | unknown, removed or **disabled** provider; unknown title |
| 400 | `UNSUPPORTED_MEDIA` | provider doesn't support that operation |
| 429 | `RATE_LIMITED` | too many requests |
| 503 | `MEDIA_UNAVAILABLE` | every queried provider failed (`extra.providers` lists safe reasons) |

Sharing a title to a room is **not** an HTTP call: the client sends the existing `change_video` socket event with the
chosen source's `playbackUrl` (host/moderator only; enforced by the server as before).

Existing auth, room and extension endpoints are unchanged (see `backend/src/routes/`). Audio/video calls use Socket.IO
only: see [SOCKET_EVENTS.md](SOCKET_EVENTS.md).
