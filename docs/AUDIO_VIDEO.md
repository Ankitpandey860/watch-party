# Real-time audio / video calls

Group voice/video for a Watch Party room, through a **LiveKit SFU** (WebRTC). Socket.IO carries only app events; **no
audio or video ever travels over Socket.IO or through this backend.**

> **Verification status:** the backend and UI are tested against a **fake media server** and a fake media session.
> A real LiveKit server and real browsers/devices were **not** available in the build environment, so real WebRTC
> media, real permission prompts and LiveKit's runtime behaviour (e.g. that revoking a publish permission also
> silences a live track) are **not verified end to end**. Run the manual checklist at the end before relying on it.

## Architecture
```
 Browser ── Socket.IO (existing ticket auth) ──►  Backend ── LiveKit server API ──►  LiveKit SFU
    │   call_join / call_state / moderation        CallService   (token, mic policy, remove, delete room)
    └──────────── WebRTC media (token from backend) ─────────────────────────────────────►┘
```
* `backend/src/calls/CallService.js` – use-cases; talks to the SFU only through a small interface.
* `backend/src/calls/LiveKitSfu.js` – the **only** file that names LiveKit (server SDK). Another SFU = another class with the same methods.
* `backend/src/models/CallModeration.js` – the room's moderation state (on the in-memory `Room`).
* `backend/src/services/roomEvents.js` – lifecycle bus: `participant_removed`, `participant_offline`, `room_deleted`, `roles_changed`. Core room code announces; the call service subscribes and cleans up. A failing listener never breaks a room operation.
* `backend/src/socket/handlers/callHandlers.js` – thin socket layer (validation, rate limits, delegate).
* Frontend: `context/CallContext.jsx` (state), `calls/livekitSession.js` (the only file using `livekit-client`, loaded lazily on first join), `components/Call/*`.

## Security model
* **Who may join:** only a current member of the room (the socket authenticated with a room-bound one-time ticket and
  joined the room), not banned and not blocked from the call. The media token is minted server-side with
  `identity = server participant id`, `name = server username`, a 10-minute TTL (`CALL_TOKEN_TTL_SECONDS`), and
  publish sources limited to camera (+ microphone when allowed). No data channel, no screen share.
* **The API secret never leaves the server.** Clients receive only `LIVEKIT_URL` and their token.
* **Roles are read from server state.** Frontend role information is never used. Every moderation event re-checks the actor.
* **Camera is always the participant's own.** No server rule restricts the camera.
* **Nothing is automatic.** Joining a room or a call turns no device on; the browser's own permission prompt appears
  only when the user presses the mic/camera button. Denied/unplugged devices show a clear message and the call continues.
* **Mute enforcement (server-side):** the microphone *publish permission* is removed at the SFU (and any live mic track is
  muted), and the same policy is embedded in every newly minted token. A participant therefore cannot unmute themselves
  or rejoin to escape it. The UI's locked mic button is cosmetic.
* **Self-reported device state** (`call_media_state`) is display-only; a "mic on" report while server-muted is refused (`CALL_MUTED`).

## Moderation rules
| Action | Event | Who | Notes |
|---|---|---|---|
| Mute all | `call_mute_all` | host, moderator | Participants (incl. guests) muted; **host and moderators are exempt**. Applies to late joiners. |
| Unmute all | `call_unmute_all` | host, moderator | Lifts mute-all and individual mutes. People then unmute **themselves**: nothing is switched on for them. |
| Mute / unmute one | `call_mute` / `call_unmute` | host, moderator | Moderators can target participants only; the host can target anyone except themselves and (when acting) the owner. |
| Remove from call | `call_remove` | host, moderator | Ends their media session and **blocks rejoining the call** (they stay in the room). |
| Allow back | `call_allow` | host, moderator | Lifts the call block. |
| View everyone's A/V status | `call_state` | everyone in the room | |

**Persisted mute state:** mute-all, individual mutes and call blocks live on the room (`room.callModeration`) for the
room's whole lifetime, so they survive reconnects, host changes and leaving/rejoining. Rooms are in-memory in this app,
so this state is lost only when the room is (restart, deletion): **there is no database table and no migration.**
If the SFU can't be reached when a moderator acts, the state is still recorded, the target is told, the moderator gets a
`CALL_UNAVAILABLE` warning, and the mute is enforced via the token on their next join.

## Lifecycle
| Event | What happens |
|---|---|
| Join room | Nothing call-related; the client asks for `call_state`. |
| `call_join` | Token minted; session recorded with mic/camera **off**. Re-joining replaces the old session (second tab). |
| `call_leave` | Session ended, participant removed from the SFU room. Independent of the watch session. |
| Socket drops | Marked "reconnecting", devices read off. After `CALL_RECONNECT_GRACE_SECONDS` (20) without return, removed from the SFU. |
| Reconnect | After `room_state` the client re-requests credentials if it was in the call: fresh token, devices off, moderation intact. |
| Leave / grace-expiry / removal / ban | `participant_removed` → SFU `removeParticipant`. |
| Room deleted / swept | `room_deleted` → SFU `deleteRoom`, sessions forgotten. |
| Role changed / host transfer | `roles_changed` → mic policy re-applied to everyone in the call (promotion = exempt, demotion = muted again). |

SFU room names are `wp_<roomCode>_<createdAt>` so a recycled room code never inherits an old media room.

## Local setup
1. Run a LiveKit server (see LiveKit's docs for current instructions), e.g. its dev mode via Docker or the binary.
2. In `backend/.env`:
```
LIVEKIT_URL=ws://localhost:7880
LIVEKIT_API_KEY=<the key your LiveKit server uses>
LIVEKIT_API_SECRET=<the matching secret>
```
3. Start backend and frontend as in the README. With the three variables unset, calls are **disabled**: the Call tab says so and the rest of the app works.
4. Browsers allow camera/microphone on `localhost` and HTTPS origins only.

## Production deployment
* Use LiveKit Cloud or a self-hosted LiveKit with a **public `wss://` URL** and valid TLS; open the UDP/TCP ports and set up TURN per LiveKit's deployment guide (corporate networks often need TURN/TLS on 443).
* Set `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` on the backend (Render environment only; never in the repo or the frontend). The frontend needs **no** new variable.
* The site must be served over HTTPS (browser requirement for camera/microphone).
* Single backend instance, as before: call sessions and moderation state are per process (see Limitations).

## Limitations
* Real WebRTC/LiveKit not verified here (see top). Webhooks are not used: "who is connected" and mic/camera icons come from the app's own session tracking and self-reports, not from LiveKit.
* Mute/call state is in memory: a backend restart drops rooms, call sessions and moderation state together. Multiple backend instances would split them.
* No screen sharing, recording, or per-participant volume controls. Maximum call size: `CALL_MAX_PARTICIPANTS` (12).
* A participant who is in the SFU room but whose app socket is offline can keep talking for up to the grace period (moderators can still mute/remove them; actions apply via the SFU).

## Manual verification checklist (needs a real LiveKit + two browsers)
1. Join the call: camera and mic are off; no permission prompt. 2. Enable mic: prompt, then others hear you.
3. Deny camera permission: message shown, call continues. 4. Unplug the mic: message shown.
5. Host presses Mute all: your live mic goes silent; the button locks; you can still enable the camera.
6. Try to unmute (console/dev tools): the SFU refuses to publish a microphone. 7. Reload the tab mid-call: you rejoin with devices off and the mute still applies.
8. Host removes you from the call: you are disconnected and cannot rejoin until allowed. 9. Close the tab: you vanish from the call after ~20 s.
10. Delete/leave the room: the media room ends.
