# 🎬 Watch Party

Watch YouTube, Vimeo, Twitch VODs and (via a browser extension) your own Netflix together in real time: synchronized play/pause/seek, live chat, host and moderator controls, and an
interactive 3D (Three.js) interface. A **Movies** section finds legal (public-domain / open-license / your own) titles through pluggable sources, and optional **voice/video calls** (LiveKit) come with host/moderator moderation. Accounts sign in with **Google** or an **e-mail one-time code**; friends join through
an **invite link with just a display name** (guest). Roles are decided by the server, never the client.

Docs: [ARCHITECTURE.md](ARCHITECTURE.md) · [docs/PROVIDERS.md](docs/PROVIDERS.md) · [docs/MEDIA_PROVIDERS.md](docs/MEDIA_PROVIDERS.md) · [docs/AUDIO_VIDEO.md](docs/AUDIO_VIDEO.md) · [docs/API.md](docs/API.md) · [docs/SOCKET_EVENTS.md](docs/SOCKET_EVENTS.md) · [docs/ENVIRONMENT.md](docs/ENVIRONMENT.md) · [docs/NETFLIX.md](docs/NETFLIX.md) · [docs/EXTENSION.md](docs/EXTENSION.md) · [docs/TESTING.md](docs/TESTING.md) · [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) · [docs/PHASE0_BASELINE.md](docs/PHASE0_BASELINE.md)

## Quick start (local, no external services)
Requires Node 20+.
```bash
# terminal 1: backend (embedded Postgres, no setup)
cd backend && npm ci && cp .env.example .env && npm run dev     # http://localhost:4000

# terminal 2: frontend
cd frontend && npm ci && npm run dev                            # http://localhost:5173
```
`backend/.env.example` defaults to `DATABASE_URL=pglite://./.data/dev` (embedded, self-migrating). Without SMTP settings
e-mail sign-in is unavailable; without Google settings Google sign-in is unavailable. Guests can always join by invite link,
but creating a room needs an account, so configure at least one sign-in method (SMTP is the quickest: e.g. a free Brevo or
Mailpit/MailHog server on localhost:1025 with `SMTP_HOST=localhost SMTP_PORT=1025 SMTP_FROM=dev@localhost`).

### Real Postgres / Neon
Set `DATABASE_URL` to a Postgres connection string, then `npm run migrate` in `backend/`.

### Google OAuth / SMTP
See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) §4–5 and `backend/.env.example` (placeholders only: never commit real values).

### Optional: Movies and calls
* **Movies** works out of the box (Internet Archive public-domain collections; add your own catalogue with `MEDIA_LIBRARY_FILE`). Adding/removing a source = one manifest entry: [docs/MEDIA_PROVIDERS.md](docs/MEDIA_PROVIDERS.md).
* **Calls** need a LiveKit server: set `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` (placeholders in `backend/.env.example`). Unset = calls disabled. See [docs/AUDIO_VIDEO.md](docs/AUDIO_VIDEO.md).

## Commands
| Where | Command | What |
|---|---|---|
| backend | `npm test` | all backend tests (node:test; embedded Postgres; set `TEST_DATABASE_URL` to also run against real Postgres) |
| backend | `npm run migrate` | apply SQL migrations |
| frontend | `npm test` | Vitest |
| extension | `npm run build` / `npm test` | build to `extension/dist` / unit tests |
| frontend | `npm run lint` / `npm run build` | ESLint / production build |
| root | `node scripts/verify-deployment.mjs <frontend> <backend>` | verify a live deployment |

## Security overview
HttpOnly opaque session cookies (hash stored), rotation and revocation; CSRF guard + CORS allow-list; one-time room-bound
socket tickets; server-authoritative roles; guests can never host/moderate; bans enforced on join; strict payload
validation and per-event rate limits; OTP codes HMAC-stored, single-use and attempt-limited; Google ID tokens verified
server-side; no secrets in the repo. Details in [ARCHITECTURE.md](ARCHITECTURE.md).

## Known limitations
* Single backend instance: rooms, socket tickets and rate limits live in memory; a restart drops rooms.
* Render/Neon free tiers cold-start (about a minute / a few seconds).
* Supported: YouTube, Vimeo, Twitch VODs, Netflix (extension). Plex, Jellyfin, Prime, Disney+ etc. are NOT implemented: see docs/PROVIDERS.md.
* Real LiveKit/WebRTC calls and the live Internet Archive API were **not** reachable from the build environment: calls are tested against a fake media server, the archive adapter against a fake `fetch` (docs/AUDIO_VIDEO.md, docs/MEDIA_PROVIDERS.md).
* Netflix has only been tested against a mock page, never real netflix.com (docs/NETFLIX.md).
* Live Google, SMTP, Vercel-rewrite and real-device 3D performance have not been verified (tests use mocks/simulations).
* Lockfiles: see DEPLOYMENT.md §3 (Vercel's install command is still to be confirmed).
