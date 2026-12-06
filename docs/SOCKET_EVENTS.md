# Socket.IO events

Connection: `POST /api/rooms/:id/ticket` returns a one-time, room-bound ticket; the socket authenticates with it.
Payloads are validated; every handler is wrapped so a bad payload or a thrown error becomes an `error_event` and never
crashes the process. Errors: `error_event { code, message }`. Rate limits are token buckets per socket (`chat`,
`playback`, `admin`, `join`, `call`, `callMedia`).

## Existing events (unchanged)
Client → server: `join_room`, `leave_room`, `play`, `pause`, `seek`, `change_video`, `time_sync`, `assign_role`,
`remove_participant`, `transfer_host`, `send_message`, `set_rate`, `update_room_settings`, `player_status`.
Server → client: `room_state`, `sync_state`, `user_joined`, `user_left`, `participants_updated`, `role_assigned`,
`participant_removed`, `host_changed`, `removed_from_room`, `new_message`, `room_settings`, `extension_status`,
`companion_ready`, `companion_ended`, `auth_expired`, `error_event`.

`change_video` now also accepts media from the Movies section: `{ url: "<https …/file.mp4>", provider: "direct" }`
(see [MEDIA_PROVIDERS.md](MEDIA_PROVIDERS.md)); who may send it is unchanged (host, or moderators when allowed).

## New: audio/video calls
Media never travels over these events; they carry app signalling and moderation only. Not available to extension
(companion) sockets. See [AUDIO_VIDEO.md](AUDIO_VIDEO.md).

### Client → server
| Event | Payload | Who | Bucket | Effect |
|---|---|---|---|---|
| `call_get_state` | – | room member | call | Replies `call_state` to the sender. |
| `call_join` | – | room member (not blocked) | call | Mints SFU credentials → `call_credentials`; records the session (devices off). Errors: `CALL_UNAVAILABLE`, `CALL_FULL`, `CALL_BLOCKED`, `NOT_IN_ROOM`, `NOT_AUTHORIZED`. |
| `call_leave` | – | room member | call | Ends the media session. |
| `call_media_state` | `{ mic: boolean, camera: boolean }` | in-call member | callMedia | Display-only status. `CALL_NOT_JOINED`; `CALL_MUTED` if `mic:true` while server-muted. |
| `call_mute_all` / `call_unmute_all` | – | host, moderator | admin | Room-wide mic restriction on/off (host + moderators exempt). |
| `call_mute` / `call_unmute` | `{ userId }` | host, moderator | admin | One participant. |
| `call_remove` | `{ userId }` | host, moderator | admin | Ends their session and blocks rejoining the call. |
| `call_allow` | `{ userId }` | host, moderator | admin | Lifts the call block. |

Moderation errors: `NOT_AUTHORIZED` (not host/moderator, or a moderator targeting the host/another moderator, or the
room owner), `CANNOT_ACT_ON_SELF`, `PARTICIPANT_NOT_FOUND`, `INVALID_PAYLOAD`, `CALL_UNAVAILABLE` (calls off, or the
media server could not be updated: the state is still saved).

### Server → client
| Event | To | Payload |
|---|---|---|
| `call_state` | whole room | `{ enabled, muteAll, maxParticipants, participants: [{ id, username, role, kind, online, inCall, connected, mic, camera, serverMuted, blocked }] }` |
| `call_credentials` | requester | `{ url, token, roomName, identity, expiresInSeconds, micAllowed }` |
| `call_forced_mute` | the affected participant | `{ allowed: boolean }` (`false` = stop publishing your mic; `true` = restriction lifted) |
| `call_ended` | the affected participant | `{ reason: "removed" \| "left" \| "left_room" \| "disconnected" }` |

`call_state` is re-broadcast whenever someone joins/leaves, changes device state, is moderated, drops or returns, or a role changes.
