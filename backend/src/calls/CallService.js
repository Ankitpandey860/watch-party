import { AppError, ERROR_CODES } from "../constants/errors.js";
import { SERVER_EVENTS } from "../constants/events.js";
import { ROLES } from "../constants/roles.js";

/**
 * Audio/video call use-cases for a Watch Party room. Talks to the media server ONLY through the `sfu`
 * object (see LiveKitSfu.js for the contract) and to clients ONLY through the `publisher`.
 *
 * Trust model: every decision reads the server's Room/Participant state; nothing a client sends about
 * roles or mute state is believed. The server is authoritative for:
 *   - who may get a media token (current, non-banned members of this room who are not blocked)
 *   - whether the microphone is allowed (Room.callModeration, embedded in the token AND pushed to the SFU)
 * Mic/camera "on" flags reported by clients are display-only hints for other people's status icons.
 *
 * Media never touches this process: clients connect to the SFU directly with the token we mint.
 */
export class CallService {
  /**
   * @param {object} deps
   * @param {object|null} deps.sfu       null when calls aren't configured (every call use-case then fails CALL_UNAVAILABLE)
   * @param {object} deps.config         config.calls
   * @param {object} deps.rooms          roomManager (getRoom)
   * @param {object} deps.events         roomEvents bus
   * @param {object} [deps.logger]
   */
  constructor({ sfu, config, rooms, events, logger = console }) {
    this.sfu = sfu;
    this.config = config;
    this.rooms = rooms;
    this.logger = logger;
    this.publisher = null; // { toRoom(roomId, event, payload), toUser(room, userId, event, payload) }
    /** @type {Map<string, Map<string, {joinedAt:number, mic:boolean, camera:boolean, connected:boolean, graceTimer:any}>>} */
    this.sessions = new Map();
    this.#subscribe(events);
  }

  get enabled() { return Boolean(this.sfu); }
  bindPublisher(publisher) { this.publisher = publisher; }

  // ---------------------------------------------------------------- reads
  roomName(room) { return `wp_${room.roomId}_${room.createdAt.toString(36)}`; }
  session(room, userId) { return this.sessions.get(room.roomId)?.get(userId) || null; }
  inCall(room, userId) { return Boolean(this.session(room, userId)); }

  snapshot(room) {
    const mod = room.callModeration;
    return {
      enabled: this.enabled,
      muteAll: mod.micLockAll,
      maxParticipants: this.config.maxParticipants,
      participants: room.listParticipants().map((p) => {
        const s = this.session(room, p.id);
        return {
          id: p.id, username: p.username, role: p.role, kind: p.kind, online: p.online,
          inCall: Boolean(s), connected: s ? s.connected : false,
          mic: s ? s.mic : false, camera: s ? s.camera : false,
          serverMuted: mod.isServerMuted(p), blocked: mod.isBlocked(p.id),
        };
      }),
    };
  }

  // ---------------------------------------------------------------- participant actions
  /** Mints credentials for `participant` (already authenticated as a member of `room`). Idempotent: re-joining replaces the session. */
  async join(room, participant) {
    this.#assertEnabled();
    if (room.isBanned(participant.id) || !room.getParticipant(participant.id)) throw new AppError(ERROR_CODES.NOT_AUTHORIZED, "You're not a member of this room.", 403);
    if (room.callModeration.isBlocked(participant.id)) throw new AppError(ERROR_CODES.CALL_BLOCKED, "You were removed from the call by the host or a moderator.", 403);
    const roomSessions = this.sessions.get(room.roomId) || new Map();
    if (!roomSessions.has(participant.id) && roomSessions.size >= this.config.maxParticipants) {
      throw new AppError(ERROR_CODES.CALL_FULL, `The call is full (${this.config.maxParticipants} people).`, 409);
    }
    const canPublishMic = room.callModeration.canSpeak(participant);
    let token;
    try {
      token = await this.sfu.createToken({
        roomName: this.roomName(room), identity: participant.id, name: participant.username,
        canPublishMic, ttlSeconds: this.config.tokenTtlSeconds,
      });
    } catch (err) {
      this.logger.error?.(`Call token creation failed: ${err?.code || err?.name}`);
      throw new AppError(ERROR_CODES.CALL_UNAVAILABLE, "Calls are unavailable right now.", 503);
    }
    // Things may have changed while we awaited: re-check before recording the session.
    if (!this.rooms.getRoom(room.roomId) || !room.getParticipant(participant.id) || room.callModeration.isBlocked(participant.id)) {
      throw new AppError(ERROR_CODES.CALL_BLOCKED, "You can't join the call right now.", 403);
    }
    this.sessions.set(room.roomId, roomSessions);
    const previous = roomSessions.get(participant.id);
    if (previous?.graceTimer) clearTimeout(previous.graceTimer);
    // A fresh join never starts with devices on: the participant enables them explicitly.
    roomSessions.set(participant.id, { joinedAt: previous?.joinedAt ?? Date.now(), mic: false, camera: false, connected: true, graceTimer: null });
    this.#emitState(room);
    return {
      url: this.sfu.url, token, roomName: this.roomName(room), identity: participant.id,
      expiresInSeconds: this.config.tokenTtlSeconds,
      micAllowed: canPublishMic,
    };
  }

  async leave(room, userId, reason = "left") {
    await this.#end(room, userId, reason, { notify: false });
  }

  /** Display-only status for the participant list. A microphone can't be reported "on" while the server forbids it. */
  setMedia(room, participant, { mic, camera }) {
    const s = this.session(room, participant.id);
    if (!s) throw new AppError(ERROR_CODES.CALL_NOT_JOINED, "Join the call first.", 409);
    if (typeof mic !== "boolean" || typeof camera !== "boolean") throw new AppError(ERROR_CODES.INVALID_PAYLOAD, "mic and camera must be true or false.", 400);
    if (mic && !room.callModeration.canSpeak(participant)) {
      s.mic = false;
      this.#emitState(room);
      throw new AppError(ERROR_CODES.CALL_MUTED, "The host or a moderator has muted your microphone.", 403);
    }
    s.mic = mic; s.camera = camera;
    this.#emitState(room);
  }

  // ---------------------------------------------------------------- moderation
  /** Returns { applied } where applied=false means the state was recorded but the media server could not be told. */
  async muteAll(room, actor) {
    this.#assertModerator(actor);
    room.callModeration.muteAll();
    return this.#enforceAll(room);
  }

  async unmuteAll(room, actor) {
    this.#assertModerator(actor);
    room.callModeration.unmuteAll();
    return this.#enforceAll(room);
  }

  async mute(room, actor, targetId) {
    const target = this.#target(room, actor, targetId);
    room.callModeration.mute(target.id);
    return this.#enforceOne(room, target);
  }

  async unmute(room, actor, targetId) {
    const target = this.#target(room, actor, targetId);
    room.callModeration.unmute(target.id);
    return this.#enforceOne(room, target);
  }

  async remove(room, actor, targetId) {
    const target = this.#target(room, actor, targetId);
    room.callModeration.block(target.id);
    const applied = await this.#end(room, target.id, "removed", { notify: true });
    this.#emitState(room);
    return { applied };
  }

  async allow(room, actor, targetId) {
    const target = this.#target(room, actor, targetId);
    room.callModeration.unblock(target.id);
    this.#emitState(room);
    return { applied: true };
  }

  // ---------------------------------------------------------------- internals
  #assertEnabled() {
    if (!this.enabled) throw new AppError(ERROR_CODES.CALL_UNAVAILABLE, "Audio/video calls aren't enabled on this server.", 503);
  }

  /** Only roles stored on the server's Participant count. */
  #assertModerator(actor) {
    this.#assertEnabled();
    if (!actor || (actor.role !== ROLES.HOST && actor.role !== ROLES.MODERATOR)) {
      throw new AppError(ERROR_CODES.NOT_AUTHORIZED, "Only the host and moderators can do that.", 403);
    }
  }

  #target(room, actor, targetId) {
    this.#assertModerator(actor);
    if (typeof targetId !== "string" || !targetId || targetId.length > 64) throw new AppError(ERROR_CODES.INVALID_PAYLOAD, "userId is required.", 400);
    if (targetId === actor.id) throw new AppError(ERROR_CODES.CANNOT_ACT_ON_SELF, "You can't do that to yourself.", 400);
    const target = room.getParticipant(targetId);
    if (!target) throw new AppError(ERROR_CODES.PARTICIPANT_NOT_FOUND, "That participant isn't here.", 404);
    // Moderators moderate participants only; the host can moderate everyone except the room owner (when acting).
    if (actor.role === ROLES.MODERATOR && target.role !== ROLES.PARTICIPANT) {
      throw new AppError(ERROR_CODES.NOT_AUTHORIZED, "Moderators can only moderate regular participants.", 403);
    }
    if (target.id === room.ownerId && actor.id !== room.ownerId) throw new AppError(ERROR_CODES.NOT_AUTHORIZED, "The room owner can't be moderated.", 403);
    return target;
  }

  async #enforceAll(room) {
    let applied = true;
    for (const p of room.listParticipants()) {
      if (this.session(room, p.id) && !(await this.#pushMic(room, p))) applied = false;
    }
    this.#emitState(room);
    return { applied };
  }

  async #enforceOne(room, participant) {
    const applied = this.session(room, participant.id) ? await this.#pushMic(room, participant) : true;
    this.#emitState(room);
    return { applied };
  }

  /** Makes the SFU match the room's moderation state for one participant. Never throws. */
  async #pushMic(room, participant) {
    const allowed = room.callModeration.canSpeak(participant);
    const s = this.session(room, participant.id);
    if (!allowed && s) s.mic = false;
    if (!allowed) this.publisher?.toUser(room, participant.id, SERVER_EVENTS.CALL_FORCED_MUTE, { allowed: false }); // cooperative fallback, in addition to the SFU
    else this.publisher?.toUser(room, participant.id, SERVER_EVENTS.CALL_FORCED_MUTE, { allowed: true });
    for (let attempt = 0; attempt < 2; attempt++) {
      try { await this.sfu.setMicAllowed(this.roomName(room), participant.id, allowed); return true; }
      catch (err) { this.logger.warn?.(`SFU mic policy update failed (attempt ${attempt + 1}): ${err?.code || err?.name}`); }
    }
    return false;
  }

  /** Ends a participant's call session: SFU disconnect, bookkeeping, notification. Returns whether the SFU was told. */
  async #end(room, userId, reason, { notify }) {
    const roomSessions = this.sessions.get(room.roomId);
    const s = roomSessions?.get(userId);
    if (!s) return true;
    if (s.graceTimer) clearTimeout(s.graceTimer);
    roomSessions.delete(userId);
    if (roomSessions.size === 0) this.sessions.delete(room.roomId);
    if (notify) this.publisher?.toUser(room, userId, SERVER_EVENTS.CALL_ENDED, { reason });
    this.#emitState(room);
    try { await this.sfu?.removeParticipant(this.roomName(room), userId); return true; }
    catch (err) { this.logger.warn?.(`SFU removeParticipant failed: ${err?.code || err?.name}`); return false; }
  }

  #emitState(room) {
    if (this.rooms.getRoom(room.roomId) === room) this.publisher?.toRoom(room.roomId, SERVER_EVENTS.CALL_STATE, this.snapshot(room));
  }

  #subscribe(events) {
    const handlers = {};
    const on = (name, fn) => { handlers[name] = fn; events.on(name, fn); };
    on("participant_removed", ({ room, userId }) => {
      // Gone from the room (left, removed, or grace expired): their media session goes with them.
      const wasBanned = room.isBanned(userId);
      return this.#end(room, userId, wasBanned ? "removed" : "left_room", { notify: false });
    });
    on("participant_offline", ({ room, userId }) => {
      const s = this.session(room, userId);
      if (!s) return;
      s.connected = false; s.mic = false; s.camera = false;
      if (s.graceTimer) clearTimeout(s.graceTimer);
      // Their media connection can outlive the app socket. Give them a short window to come back, then clean up.
      s.graceTimer = setTimeout(() => {
        const cur = this.session(room, userId);
        if (cur && !cur.connected) this.#end(room, userId, "disconnected", { notify: false });
      }, this.config.reconnectGraceMs);
      s.graceTimer.unref?.();
      this.#emitState(room);
    });
    on("room_deleted", ({ room }) => {
      const roomSessions = this.sessions.get(room.roomId);
      for (const s of roomSessions?.values() || []) if (s.graceTimer) clearTimeout(s.graceTimer);
      this.sessions.delete(room.roomId);
      if (!this.sfu) return;
      return this.sfu.deleteRoom(this.roomName(room)).catch((err) => this.logger.warn?.(`SFU deleteRoom failed: ${err?.code || err?.name}`));
    });
    on("roles_changed", ({ room }) => {
      // Promotion/demotion changes who is exempt from mute: re-apply the policy to everyone in the call.
      if (!this.sessions.has(room.roomId)) return;
      return this.#enforceAll(room);
    });
    // Removes only OUR listeners (the bus is shared by the whole process).
    this.unsubscribe = () => { for (const [name, fn] of Object.entries(handlers)) events.off(name, fn); };
  }

  /** Test/shutdown helper: clears timers. */
  dispose() {
    this.unsubscribe?.();
    for (const m of this.sessions.values()) for (const s of m.values()) if (s.graceTimer) clearTimeout(s.graceTimer);
    this.sessions.clear();
  }
}
