import { ROLES } from "../constants/roles.js";

/**
 * A room's audio moderation state. Lives on the Room (server-side, authoritative) for the room's whole
 * lifetime, so it survives reconnects, host changes and participants leaving and returning. Rooms are
 * in-memory in this app, so this persists exactly as long as the room does (no database table).
 *
 *   micLockAll   "mute all" is in force: participants (not host/moderators) may not publish a microphone
 *   muted        principal ids individually muted by the host/moderators
 *   allowed      principal ids the host/moderators explicitly let speak while micLockAll is on
 *   blocked      principal ids removed from the call; they may not rejoin it until allowed back
 *
 * Camera is never restricted here: participants always control their own camera.
 */
export class CallModeration {
  constructor() {
    this.micLockAll = false;
    this.muted = new Set();
    this.allowed = new Set();
    this.blocked = new Set();
  }

  /** Host and moderators are exempt from every mute: they moderate, they are not moderated. */
  static exempt(role) {
    return role === ROLES.HOST || role === ROLES.MODERATOR;
  }

  /** May this participant publish a microphone right now? */
  canSpeak(participant) {
    if (!participant) return false;
    if (CallModeration.exempt(participant.role)) return true;
    if (this.muted.has(participant.id)) return false;
    if (this.micLockAll && !this.allowed.has(participant.id)) return false;
    return true;
  }

  isServerMuted(participant) {
    return !this.canSpeak(participant);
  }

  muteAll() { this.micLockAll = true; this.allowed.clear(); }
  /** Lifts mute-all AND individual mutes: everyone may speak again (they unmute themselves). */
  unmuteAll() { this.micLockAll = false; this.muted.clear(); this.allowed.clear(); }
  mute(id) { this.muted.add(id); this.allowed.delete(id); }
  unmute(id) { this.muted.delete(id); if (this.micLockAll) this.allowed.add(id); }
  block(id) { this.blocked.add(id); }
  unblock(id) { this.blocked.delete(id); }
  isBlocked(id) { return this.blocked.has(id); }

  toPublic() {
    return { muteAll: this.micLockAll };
  }
}
