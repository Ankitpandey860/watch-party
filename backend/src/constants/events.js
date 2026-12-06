// Client -> Server
export const CLIENT_EVENTS = Object.freeze({
  JOIN_ROOM: "join_room",
  LEAVE_ROOM: "leave_room",
  PLAY: "play",
  PAUSE: "pause",
  SEEK: "seek",
  CHANGE_VIDEO: "change_video",
  // Lightweight periodic ping from whoever is playing, carrying just the
  // current playback position. Does NOT toggle playing/paused and does NOT
  // force a hard seek on clients — it only updates the server's authoritative
  // clock so drift-correction and rejoin snapshots stay accurate between
  // discrete play/pause/seek commands.
  TIME_SYNC: "time_sync",
  ASSIGN_ROLE: "assign_role",
  REMOVE_PARTICIPANT: "remove_participant",
  TRANSFER_HOST: "transfer_host",
  SEND_MESSAGE: "send_message",
  SET_RATE: "set_rate",
  UPDATE_ROOM_SETTINGS: "update_room_settings",
  PLAYER_STATUS: "player_status", // a participant reports whether their own player is on the right title
  // Audio/video call (media itself flows over WebRTC through the SFU, never over Socket.IO)
  CALL_GET_STATE: "call_get_state",
  CALL_JOIN: "call_join",
  CALL_LEAVE: "call_leave",
  CALL_MEDIA_STATE: "call_media_state", // self-reported mic/camera on-off, for other people's status icons
  CALL_MUTE_ALL: "call_mute_all",
  CALL_UNMUTE_ALL: "call_unmute_all",
  CALL_MUTE: "call_mute",
  CALL_UNMUTE: "call_unmute",
  CALL_REMOVE: "call_remove",
  CALL_ALLOW: "call_allow", // lets someone removed from the call back in
});

// Server -> Client
export const SERVER_EVENTS = Object.freeze({
  ROOM_STATE: "room_state", // full snapshot sent right after a successful join
  SYNC_STATE: "sync_state", // playback state broadcast (play/pause/seek/change_video)
  USER_JOINED: "user_joined",
  USER_LEFT: "user_left",
  PARTICIPANTS_UPDATED: "participants_updated",
  ROLE_ASSIGNED: "role_assigned",
  PARTICIPANT_REMOVED: "participant_removed",
  HOST_CHANGED: "host_changed",
  REMOVED_FROM_ROOM: "removed_from_room", // sent only to the participant who got kicked
  NEW_MESSAGE: "new_message", // broadcast to the room whenever a chat message is sent
  ROOM_SETTINGS: "room_settings", // host-controlled room settings changed
  EXTENSION_STATUS: "extension_status", // to the user's own web sockets: their paired extension connected/disconnected
  COMPANION_READY: "companion_ready", // to an extension socket right after it attached to its room
  COMPANION_ENDED: "companion_ended", // to an extension socket just before it is cut off (reason included)
  CALL_STATE: "call_state", // room-wide: who is in the call, their A/V status, moderation flags
  CALL_CREDENTIALS: "call_credentials", // to the requester only: SFU url + short-lived token
  CALL_FORCED_MUTE: "call_forced_mute", // to the muted participant: stop publishing your microphone
  CALL_ENDED: "call_ended", // to one participant: your call session ended (removed / room closed / disconnected)
  AUTH_EXPIRED: "auth_expired", // session ended (expired / logged out / revoked); the socket is then closed
  ERROR: "error_event", // "error" is a reserved Socket.IO event name, so we use our own
});
