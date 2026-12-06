import { EventEmitter } from "node:events";

/**
 * Process-wide room LIFECYCLE bus. Core room code announces what happened; features (e.g. audio/video
 * calls) subscribe and clean up after themselves. This keeps room logic free of feature knowledge.
 *
 *   participant_removed  { room, userId }   left, was removed, or grace period expired
 *   participant_offline  { room, userId }   socket dropped (they may still come back)
 *   room_deleted         { room }           room garbage-collected / deleted
 *   roles_changed        { room }           someone's role changed (assign_role, host transfer/failover)
 *
 * A listener that throws must never break the room operation that announced the event.
 */
class RoomEvents extends EventEmitter {
  announce(event, payload) {
    for (const fn of this.listeners(event)) {
      try {
        const out = fn(payload);
        if (out && typeof out.catch === "function") out.catch(() => {});
      } catch { /* a feature's cleanup failing must not affect the room */ }
    }
  }
}
export const roomEvents = new RoomEvents();
roomEvents.setMaxListeners(50);
export default roomEvents;
