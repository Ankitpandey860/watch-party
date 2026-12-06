import { AccessToken, RoomServiceClient, TrackSource } from "livekit-server-sdk";

/**
 * The SFU contract CallService depends on (the only place LiveKit is named). To use another SFU, write
 * another class with these methods and construct it in calls/index.js.
 *
 *   url                                   public WebSocket URL clients connect to
 *   createToken({ roomName, identity, name, canPublishMic, ttlSeconds })  -> Promise<string>
 *   setMicAllowed(roomName, identity, allowed)   revoke/restore microphone publishing; revoking also silences a live mic
 *   removeParticipant(roomName, identity)        disconnect them from the media room
 *   deleteRoom(roomName)                         end the media room for everyone
 *
 * Every method rejects on failure; "not found" (they never connected / room already gone) is success.
 */
const sources = (mic) => (mic ? [TrackSource.CAMERA, TrackSource.MICROPHONE] : [TrackSource.CAMERA]);
const isNotFound = (err) => err?.status === 404 || err?.code === "not_found" || /not.?found|does not exist/i.test(String(err?.message));
const quiet = async (fn) => { try { return await fn(); } catch (err) { if (!isNotFound(err)) throw err; return undefined; } };

export class LiveKitSfu {
  /** @param {{ url: string, apiKey: string, apiSecret: string, client?: object }} opts  `client` is injectable for tests */
  constructor({ url, apiKey, apiSecret, client }) {
    this.url = url;
    this.apiKey = apiKey;
    this.apiSecret = apiSecret;
    // The server API speaks HTTP(S) on the same host as the client WebSocket URL.
    this.client = client || new RoomServiceClient(url.replace(/^ws(s?):/i, "http$1:"), apiKey, apiSecret);
  }

  async createToken({ roomName, identity, name, canPublishMic, ttlSeconds }) {
    const token = new AccessToken(this.apiKey, this.apiSecret, { identity, name, ttl: ttlSeconds });
    token.addGrant({
      roomJoin: true, room: roomName,
      canSubscribe: true, canPublish: true, canPublishData: false, // nothing but camera/mic; no data channel, no screen share
      canPublishSources: sources(canPublishMic),
    });
    return token.toJwt();
  }

  async setMicAllowed(roomName, identity, allowed) {
    await quiet(() => this.client.updateParticipant(roomName, identity, {
      permission: { canSubscribe: true, canPublish: true, canPublishData: false, canPublishSources: sources(allowed) },
    }));
    if (allowed) return;
    // Revoking the permission stops NEW publishing; also mute whatever is live right now.
    const info = await quiet(() => this.client.getParticipant(roomName, identity));
    for (const t of info?.tracks || []) {
      if (t.source === TrackSource.MICROPHONE && !t.muted) await quiet(() => this.client.mutePublishedTrack(roomName, identity, t.sid, true));
    }
  }

  removeParticipant(roomName, identity) { return quiet(() => this.client.removeParticipant(roomName, identity)); }
  deleteRoom(roomName) { return quiet(() => this.client.deleteRoom(roomName)); }
}
