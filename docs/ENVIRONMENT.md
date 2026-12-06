# Environment variables added for Media Discovery and Calls

Everything else is unchanged (see `backend/.env.example` for the full annotated list). **Secrets go in the host's
environment only (e.g. Render), never in the repo or the frontend.** The frontend gained **no** new variables.

## Media discovery (backend)
| Variable | Default | Purpose |
|---|---|---|
| `MEDIA_PROVIDERS` | all enabled in the manifest | If set, ONLY these provider ids are enabled (comma list). |
| `MEDIA_PROVIDERS_DISABLED` | – | Provider ids to switch off. |
| `MEDIA_PROVIDER_TIMEOUT_MS` | `6000` | Per-provider call timeout (min 500). |
| `MEDIA_CACHE_TTL_SECONDS` | `60` | Search cache lifetime (0 disables). |
| `DIRECT_MEDIA_HOSTS` | – | Extra hosts allowed for direct `https` video links, in addition to hosts declared by enabled providers. |
| `RL_MEDIA_PER_PRINCIPAL` | `60` | Media API requests per minute per user. |
| `IA_COLLECTIONS` | `feature_films,silent_films,prelinger` | Internet Archive adapter: collections to search. |
| `MEDIA_LIBRARY_FILE` | – | "My library" adapter: path to your JSON catalogue (only media you own or may share). Inactive until set. |

A provider you add yourself declares its own variables (`requiredEnv`/`optionalEnv`); the registry hands it only those.

## Audio/video calls (backend)
| Variable | Default | Purpose |
|---|---|---|
| `LIVEKIT_URL` | – | Public WebSocket URL of your LiveKit server (`wss://…`; `ws://` for local dev). Sent to clients with their token. |
| `LIVEKIT_API_KEY` | – | **Secret-class.** LiveKit API key. Server only. |
| `LIVEKIT_API_SECRET` | – | **Secret.** Server only; never sent to clients, never logged. |
| `CALL_TOKEN_TTL_SECONDS` | `600` | Media token lifetime (min 60). |
| `CALL_RECONNECT_GRACE_SECONDS` | `20` | How long a dropped participant's media session is kept. |
| `CALL_MAX_PARTICIPANTS` | `12` | Maximum people in one call (min 2). |

Calls are enabled only when `LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` are **all** set (and the URL starts
with `ws://`/`wss://`); otherwise the feature reports itself disabled and the rest of the app is unaffected.

## Database
**No migrations.** Rooms (and therefore call/mute state) are in memory; discovery keeps no data. Existing users, sessions and
records are untouched.
