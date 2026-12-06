import { roomManager } from "../../services/roomManager.js";
import { CLIENT_EVENTS, SERVER_EVENTS } from "../../constants/events.js";
import { AppError, ERROR_CODES } from "../../constants/errors.js";
import { emitError } from "../socketUtils.js";
import { onPayload, onSignal } from "../safeHandler.js";

/**
 * Socket layer for audio/video calls: parse, authenticate against server room state, delegate to
 * CallService. Media itself never travels here; clients get a token and talk to the SFU over WebRTC.
 */
function getRoomAndActor(socket) {
  const { roomId, userId } = socket.data;
  if (!roomId || !userId) throw new AppError(ERROR_CODES.NOT_IN_ROOM, "Join a room first.", 400);
  const room = roomManager.getRoom(roomId);
  if (!room) throw new AppError(ERROR_CODES.ROOM_NOT_FOUND, "This room no longer exists.", 404);
  const actor = room.getParticipant(userId);
  if (!actor || room.isBanned(userId)) throw new AppError(ERROR_CODES.PARTICIPANT_NOT_FOUND, "You're not in this room.", 403);
  return { room, actor };
}

export function registerCallHandlers(io, socket, { calls }) {
  // The whole feature is invisible to companion (extension) sockets: this function isn't called for them.

  // The moderator is told when the media server could not be updated (the mute is still recorded and
  // will be enforced on the participant's next token), so a failure is never silent.
  const warnIfNotApplied = (result) => {
    if (result && result.applied === false) {
      emitError(socket, new AppError(ERROR_CODES.CALL_UNAVAILABLE, "Saved, but the media server couldn't be updated right now. It will be enforced when they reconnect.", 503));
    }
  };

  onSignal(socket, CLIENT_EVENTS.CALL_GET_STATE, () => {
    const { room } = getRoomAndActor(socket);
    socket.emit(SERVER_EVENTS.CALL_STATE, calls.snapshot(room));
  }, { bucket: "call" });

  onSignal(socket, CLIENT_EVENTS.CALL_JOIN, async () => {
    const { room, actor } = getRoomAndActor(socket);
    const credentials = await calls.join(room, actor);
    // Re-check: the socket may have dropped or left the room while the token was being minted.
    if (socket.data.roomId !== room.roomId) { await calls.leave(room, actor.id, "left"); return; }
    socket.emit(SERVER_EVENTS.CALL_CREDENTIALS, credentials);
  }, { bucket: "call" });

  onSignal(socket, CLIENT_EVENTS.CALL_LEAVE, async () => {
    const { room, actor } = getRoomAndActor(socket);
    await calls.leave(room, actor.id, "left");
  }, { bucket: "call" });

  onPayload(socket, CLIENT_EVENTS.CALL_MEDIA_STATE, ({ mic, camera }) => {
    const { room, actor } = getRoomAndActor(socket);
    calls.setMedia(room, actor, { mic, camera });
  }, { bucket: "callMedia" });

  onSignal(socket, CLIENT_EVENTS.CALL_MUTE_ALL, async () => {
    const { room, actor } = getRoomAndActor(socket);
    warnIfNotApplied(await calls.muteAll(room, actor));
  }, { bucket: "admin" });

  onSignal(socket, CLIENT_EVENTS.CALL_UNMUTE_ALL, async () => {
    const { room, actor } = getRoomAndActor(socket);
    warnIfNotApplied(await calls.unmuteAll(room, actor));
  }, { bucket: "admin" });

  for (const [event, method] of [
    [CLIENT_EVENTS.CALL_MUTE, "mute"], [CLIENT_EVENTS.CALL_UNMUTE, "unmute"],
    [CLIENT_EVENTS.CALL_REMOVE, "remove"], [CLIENT_EVENTS.CALL_ALLOW, "allow"],
  ]) {
    onPayload(socket, event, async ({ userId }) => {
      const { room, actor } = getRoomAndActor(socket);
      warnIfNotApplied(await calls[method](room, actor, userId));
    }, { bucket: "admin" });
  }
}

/** Adapts Socket.IO to the CallService publisher interface. */
export function createCallPublisher(io) {
  return {
    toRoom: (roomId, event, payload) => io.to(roomId).emit(event, payload),
    toUser: (room, userId, event, payload) => {
      const socketId = room.getParticipant(userId)?.socketId;
      if (socketId) io.to(socketId).emit(event, payload);
    },
  };
}
