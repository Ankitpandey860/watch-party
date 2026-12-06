// Audio/video calls: session creation + authorization, device-state rules, moderation (host / moderator /
// unauthorized), persisted mute state, removal, disconnect/reconnect, and media cleanup.
// The media server is a FAKE (tests/_helpers/fakeSfu.js): no real LiveKit/WebRTC is exercised here.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { TokenVerifier } from "livekit-server-sdk";
import { startServer, sleep, createRoomWithHost, joinAsParticipant, joinAsUser } from "./_helpers/harness.js";
import { FakeSfu } from "./_helpers/fakeSfu.js";
import { CallModeration } from "../src/models/CallModeration.js";
import { LiveKitSfu } from "../src/calls/LiveKitSfu.js";

let server, sfu;
before(async () => {
  sfu = new FakeSfu();
  server = await startServer({ env: { CALL_RECONNECT_GRACE_SECONDS: "0.5", DISCONNECT_GRACE_SECONDS: "2", CALL_MAX_PARTICIPANTS: "4" }, contextOptions: { sfu } });
});
after(async () => server.close());

const roomOf = (roomId) => server.roomManager.getRoom(roomId);
const snap = (roomId) => server.ctx.calls.snapshot(roomOf(roomId));
const who = (roomId, id) => snap(roomId).participants.find((p) => p.id === id);
const callName = (roomId) => server.ctx.calls.roomName(roomOf(roomId));

/** host (signed in) + moderator-to-be (signed in) + signed-in participant + guest, all connected. */
async function scene() {
  const r = await createRoomWithHost(server, "Host");
  const mod = await joinAsUser(server, r.roomId, "Mod");
  await r.host.request("assign_role", { userId: mod.userId, role: "moderator" }, "role_assigned");
  const pat = await joinAsUser(server, r.roomId, "Pat");
  const guest = await joinAsParticipant(server, r.roomId, "Gus");
  return { ...r, mod, pat, guest, hostId: r.hostUserId };
}
const joinCall = (client) => { const since = client.mark(); client.emit("call_join"); return client.waitFor("call_credentials", { since }); };
const errorCode = async (client, event, payload) => {
  const since = client.mark();
  client.emit(event, payload);
  return (await client.waitFor("error_event", { since })).code;
};
const noError = (client, since) => client.expectNone("error_event", { since, ms: 120 });

describe("moderation model (pure)", () => {
  const p = (id, role = "participant") => ({ id, role });
  test("host and moderators are exempt; participants follow mute-all and individual mutes; unmute-all clears both", () => {
    const m = new CallModeration();
    assert.equal(m.canSpeak(p("a")), true);
    m.muteAll();
    assert.deepEqual([m.canSpeak(p("a")), m.canSpeak(p("h", "host")), m.canSpeak(p("m", "moderator"))], [false, true, true]);
    m.unmute("a"); // explicit exception while mute-all is on
    assert.equal(m.canSpeak(p("a")), true);
    m.mute("a");
    assert.equal(m.canSpeak(p("a")), false);
    m.unmuteAll();
    assert.deepEqual([m.micLockAll, m.canSpeak(p("a"))], [false, true]);
    m.mute("b");
    assert.equal(m.isServerMuted(p("b")), true);
    assert.equal(m.canSpeak(null), false);
  });
});

describe("real LiveKit adapter (no network: token signing + a stub RoomServiceClient)", () => {
  const KEY = "test-api-key", SECRET = "test-api-secret-test-api-secret-1234";
  const stub = () => { const calls = []; const client = new Proxy({}, { get: (_t, name) => async (...a) => { calls.push([name, ...a]); return name === "getParticipant" ? { tracks: [{ sid: "TR_mic", source: 2, muted: false }, { sid: "TR_cam", source: 1, muted: false }] } : {}; } }); return { calls, client }; };

  test("tokens carry identity, display name, the media room, and ONLY camera (+ mic when allowed); no data channel", async () => {
    const { client } = stub();
    const sfuReal = new LiveKitSfu({ url: "wss://lk.example.test", apiKey: KEY, apiSecret: SECRET, client });
    const verifier = new TokenVerifier(KEY, SECRET);
    for (const mic of [true, false]) {
      const jwt = await sfuReal.createToken({ roomName: "wp_ABC_1", identity: "user-1", name: "Sam", canPublishMic: mic, ttlSeconds: 600 });
      const c = await verifier.verify(jwt);
      assert.deepEqual([c.sub, c.name, c.video.room, c.video.roomJoin, c.video.canSubscribe, c.video.canPublishData], ["user-1", "Sam", "wp_ABC_1", true, true, false]);
      const src = c.video.canPublishSources.map(String).sort();
      assert.deepEqual(src, mic ? ["camera", "microphone"] : ["camera"]);
      assert.ok(c.exp - c.nbf <= 600 + 5);
      assert.ok(!JSON.stringify(c).includes(SECRET));
    }
    const forged = await new LiveKitSfu({ url: "wss://lk.example.test", apiKey: KEY, apiSecret: "a-different-secret-a-different-secret", client }).createToken({ roomName: "r", identity: "i", name: "n", canPublishMic: true, ttlSeconds: 60 });
    await assert.rejects(() => verifier.verify(forged));
  });

  test("revoking the mic updates permissions and mutes the live microphone track only; restoring doesn't touch tracks", async () => {
    const { calls, client } = stub();
    const sfuReal = new LiveKitSfu({ url: "wss://lk.example.test", apiKey: KEY, apiSecret: SECRET, client });
    await sfuReal.setMicAllowed("room1", "u1", false);
    assert.equal(calls[0][0], "updateParticipant");
    assert.deepEqual(calls[0][3].permission.canPublishSources, [1]);
    assert.deepEqual(calls.filter((c) => c[0] === "mutePublishedTrack").map((c) => c.slice(1)), [["room1", "u1", "TR_mic", true]]);
    calls.length = 0;
    await sfuReal.setMicAllowed("room1", "u1", true);
    assert.deepEqual(calls.map((c) => c[0]), ["updateParticipant"]);
    assert.deepEqual(calls[0][3].permission.canPublishSources, [1, 2]);
  });

  test("'not found' from the media server (they never connected / room gone) is success; other errors propagate", async () => {
    const nf = new LiveKitSfu({ url: "wss://x.test", apiKey: KEY, apiSecret: SECRET, client: { removeParticipant: async () => { throw Object.assign(new Error("participant does not exist"), { status: 404 }); }, deleteRoom: async () => { throw new Error("boom"); } } });
    await nf.removeParticipant("r", "u");
    await assert.rejects(() => nf.deleteRoom("r"), /boom/);
  });

  test("the server API URL is derived from the client WebSocket URL", () => {
    // RoomServiceClient keeps its host; ws(s) -> http(s)
    const real = new LiveKitSfu({ url: "wss://lk.example.test", apiKey: KEY, apiSecret: SECRET });
    assert.match(real.client.rpc?.host ?? real.client.host ?? "", /^https:\/\/lk\.example\.test/);
  });
});

describe("session creation and authorization", () => {
  test("a room member gets a short-lived token for THIS room with their server identity/name; devices are NOT enabled", async () => {
    const { roomId, pat } = await scene();
    const creds = await joinCall(pat.client);
    assert.deepEqual([creds.url, creds.identity, creds.roomName, creds.micAllowed], [sfu.url, pat.userId, callName(roomId), true]);
    assert.match(creds.token, /^fake-token-/);
    const t = sfu.tokens.at(-1);
    assert.deepEqual([t.identity, t.name, t.canPublishMic, t.roomName], [pat.userId, "Pat", true, callName(roomId)]);
    const me = who(roomId, pat.userId);
    assert.deepEqual([me.inCall, me.mic, me.camera, me.connected], [true, false, false, true]);
    assert.ok(!JSON.stringify(creds).includes("secret"), "no API secret is ever sent to clients");
  });

  test("everyone in the room is notified of the call roster; joining/leaving the call is independent of the watch session", async () => {
    const { roomId, host, pat } = await scene();
    const since = host.mark();
    await joinCall(pat.client);
    const st = await host.waitFor("call_state", { since, where: (s) => s.participants.some((p) => p.id === pat.userId && p.inCall) });
    assert.equal(st.enabled, true);
    pat.client.emit("call_leave");
    await host.waitFor("call_state", { since, where: (s) => s.participants.some((p) => p.id === pat.userId && !p.inCall) });
    assert.equal(roomOf(roomId).getParticipant(pat.userId).online, true, "still in the room and watching");
    assert.deepEqual(sfu.removed.at(-1), { roomName: callName(roomId), identity: pat.userId });
  });

  test("guests (valid room members) can join; users outside the room, or before join_room, cannot", async () => {
    const { roomId, guest } = await scene();
    assert.ok((await joinCall(guest.client)).token);
    const outsider = await server.actor().signIn("outsider");
    const c = await outsider.connect(roomId); // authenticated, ticket for the room, but never joined it
    assert.equal(await errorCode(c, "call_join"), "NOT_IN_ROOM");
    assert.equal(await errorCode(c, "call_get_state"), "NOT_IN_ROOM");
    assert.equal(await errorCode(c, "call_mute_all"), "NOT_IN_ROOM");
  });

  test("a socket without a valid ticket never reaches the call handlers", async () => {
    const raw = server.rawClient({ ticket: "forged" });
    await assert.rejects(() => raw.connected(), /TICKET_INVALID/);
  });

  test("a banned (removed) user can't get call credentials by any route", async () => {
    const { roomId, host, pat } = await scene();
    await host.request("remove_participant", { userId: pat.userId }, "participant_removed");
    const ghost = { id: pat.userId, username: "Pat", role: "participant" };
    await assert.rejects(() => server.ctx.calls.join(roomOf(roomId), ghost), { code: "NOT_AUTHORIZED" }); // gone + banned
  });

  test("the call is capped (CALL_MAX_PARTICIPANTS) but re-joining your own session is always allowed", async () => {
    const r = await createRoomWithHost(server, "Host");
    const people = [r.host];
    for (const n of ["A", "B", "C"]) people.push((await joinAsParticipant(server, r.roomId, n)).client);
    const extra = (await joinAsParticipant(server, r.roomId, "D")).client;
    for (const c of people) await joinCall(c);
    assert.equal(await errorCode(extra, "call_join"), "CALL_FULL");
    assert.ok((await joinCall(people[1])).token); // existing member re-joins
  });

  test("media-server failure while minting a token -> CALL_UNAVAILABLE and no session is recorded", async () => {
    const { roomId, pat } = await scene();
    sfu.failTokens = true;
    try { assert.equal(await errorCode(pat.client, "call_join"), "CALL_UNAVAILABLE"); } finally { sfu.failTokens = false; }
    assert.equal(who(roomId, pat.userId).inCall, false);
  });
});

describe("calls not configured", () => {
  test("without LIVEKIT_* settings the feature reports disabled and refuses to mint anything; the rest of the app works", async () => {
    const s = await startServer({ contextOptions: { sfu: undefined } });
    try {
      assert.equal(s.ctx.calls.enabled, false);
      const r = await createRoomWithHost(s, "Host");
      const snapEv = await r.host.request("call_get_state", undefined, "call_state");
      assert.equal(snapEv.enabled, false);
      assert.equal(await errorCode(r.host, "call_join"), "CALL_UNAVAILABLE");
      assert.equal(await errorCode(r.host, "call_mute_all"), "CALL_UNAVAILABLE");
      await r.host.request("change_video", { url: "dQw4w9WgXcQ" }, "sync_state", { where: (e) => e.reason === "change_video" }); // playback unaffected
      const e = await r.host.request("play", {}, "sync_state", { where: (x) => x.reason === "play" });
      assert.equal(e.playing, true);
    } finally { await s.close(); }
  });
});

describe("device permissions: nothing is automatic, the camera is always the participant's own", () => {
  test("call_media_state is display-only and requires being in the call; payload is validated", async () => {
    const { roomId, pat } = await scene();
    assert.equal(await errorCode(pat.client, "call_media_state", { mic: true, camera: true }), "CALL_NOT_JOINED");
    await joinCall(pat.client);
    for (const bad of [{}, { mic: "yes", camera: true }, { mic: true }, null, [1]]) assert.equal(await errorCode(pat.client, "call_media_state", bad), "INVALID_PAYLOAD");
    const since = pat.client.mark();
    pat.client.emit("call_media_state", { mic: true, camera: true });
    await pat.client.waitFor("call_state", { since, where: (s) => s.participants.find((p) => p.id === pat.userId).mic });
    assert.deepEqual([who(roomId, pat.userId).mic, who(roomId, pat.userId).camera], [true, true]);
  });

  test("the camera is never restricted: not by mute-all, not by an individual mute", async () => {
    const { roomId, host, pat } = await scene();
    await joinCall(pat.client);
    host.emit("call_mute_all");
    await pat.client.waitFor("call_forced_mute", { where: (e) => e.allowed === false });
    host.emit("call_mute", { userId: pat.userId });
    pat.client.emit("call_media_state", { mic: false, camera: true });
    await pat.client.waitFor("call_state", { where: (s) => s.participants.find((p) => p.id === pat.userId).camera });
    assert.equal(who(roomId, pat.userId).camera, true);
    assert.ok(sfu.tokens.every((t) => t.name !== undefined));
  });
});

describe("mute-all", () => {
  test("HOST mute-all: participants and guests are muted at the media server; host and moderators are exempt", async () => {
    const { roomId, host, mod, pat, guest, hostId } = await scene();
    for (const c of [host, mod.client, pat.client, guest.client]) await joinCall(c);
    sfu.micPolicy.length = 0;
    const since = pat.client.mark();
    host.emit("call_mute_all");
    await pat.client.waitFor("call_forced_mute", { since, where: (e) => e.allowed === false });
    await guest.client.waitFor("call_forced_mute", { where: (e) => e.allowed === false });
    await host.waitFor("call_state", { where: (s) => s.muteAll === true });
    assert.equal(snap(roomId).muteAll, true);
    assert.equal(sfu.lastMicPolicy(pat.userId).allowed, false);
    assert.equal(sfu.lastMicPolicy(guest.userId).allowed, false);
    assert.equal(sfu.lastMicPolicy(hostId)?.allowed ?? true, true);
    assert.equal(sfu.lastMicPolicy(mod.userId)?.allowed ?? true, true);
    assert.equal(who(roomId, pat.userId).serverMuted, true);
    assert.equal(who(roomId, mod.userId).serverMuted, false);
    assert.equal(who(roomId, hostId).serverMuted, false);
  });

  test("MODERATOR mute-all works the same", async () => {
    const { roomId, mod, pat } = await scene();
    await joinCall(pat.client);
    mod.client.emit("call_mute_all");
    await pat.client.waitFor("call_forced_mute", { where: (e) => e.allowed === false });
    assert.equal(roomOf(roomId).callModeration.micLockAll, true);
    assert.equal(sfu.lastMicPolicy(pat.userId).allowed, false);
  });

  test("a participant can NOT override a server-enforced mute: self-unmute, un-muting others and 'mic on' reports are refused", async () => {
    const { roomId, host, pat, guest } = await scene();
    await joinCall(pat.client);
    host.emit("call_mute_all");
    await pat.client.waitFor("call_forced_mute", { where: (e) => e.allowed === false });
    assert.equal(await errorCode(pat.client, "call_unmute", { userId: pat.userId }), "NOT_AUTHORIZED");
    assert.equal(await errorCode(pat.client, "call_unmute_all"), "NOT_AUTHORIZED");
    assert.equal(await errorCode(pat.client, "call_media_state", { mic: true, camera: false }), "CALL_MUTED");
    assert.equal(who(roomId, pat.userId).mic, false);
    assert.equal(roomOf(roomId).callModeration.canSpeak(roomOf(roomId).getParticipant(pat.userId)), false);
    // a role field smuggled into a payload changes nothing
    assert.equal(await errorCode(pat.client, "call_unmute_all", { role: "host", isHost: true }), "NOT_AUTHORIZED");
    assert.equal(await errorCode(guest.client, "call_mute_all"), "NOT_AUTHORIZED");
  });

  test("mute state is PERSISTED on the room: late joiners get no mic permission, rejoining doesn't clear it", async () => {
    const { roomId, host, pat } = await scene();
    host.emit("call_mute_all");
    await host.waitFor("call_state", { where: (s) => s.muteAll });
    const creds = await joinCall(pat.client);           // joins AFTER mute-all
    assert.equal(creds.micAllowed, false);
    assert.equal(sfu.tokens.at(-1).canPublishMic, false);
    pat.client.emit("call_leave");
    await sleep(60);
    const again = await joinCall(pat.client);            // leave + rejoin does not escape it
    assert.equal(again.micAllowed, false);
    // ...and survives the muted person disconnecting and coming back on a new connection
    pat.client.close();
    const back = await pat.actor.enter(roomId);
    assert.equal((await joinCall(back)).micAllowed, false);
    assert.equal(roomOf(roomId).callModeration.micLockAll, true);
  });

  test("unmute-all lifts the restriction (people then unmute themselves; nothing is switched on for them)", async () => {
    const { roomId, host, pat } = await scene();
    await joinCall(pat.client);
    host.emit("call_mute_all");
    await pat.client.waitFor("call_forced_mute", { where: (e) => e.allowed === false });
    const since = pat.client.mark();
    host.emit("call_unmute_all");
    await pat.client.waitFor("call_forced_mute", { since, where: (e) => e.allowed === true });
    assert.equal(sfu.lastMicPolicy(pat.userId).allowed, true);
    assert.deepEqual([snap(roomId).muteAll, who(roomId, pat.userId).serverMuted, who(roomId, pat.userId).mic], [false, false, false]);
    pat.client.emit("call_media_state", { mic: true, camera: false });
    await pat.client.waitFor("call_state", { where: (s) => s.participants.find((p) => p.id === pat.userId).mic });
  });

  test("the mute outlives a change of host (it is room state, not host state)", async () => {
    const { roomId, host, mod, pat } = await scene();
    await joinCall(pat.client);
    host.emit("call_mute_all");
    await pat.client.waitFor("call_forced_mute", { where: (e) => e.allowed === false });
    await host.request("transfer_host", { userId: mod.userId }, "host_changed");
    assert.equal(roomOf(roomId).callModeration.micLockAll, true);
    assert.equal(who(roomId, pat.userId).serverMuted, true);
    const since = mod.client.mark();
    mod.client.emit("call_unmute_all"); // the new host may lift it
    await mod.client.waitFor("call_state", { since, where: (s) => !s.muteAll });
  });

  test("promotion to moderator re-applies the policy (exempt now); demotion re-applies it (muted again)", async () => {
    const { roomId, host, pat } = await scene();
    await joinCall(pat.client);
    host.emit("call_mute_all");
    await pat.client.waitFor("call_forced_mute", { where: (e) => e.allowed === false });
    sfu.micPolicy.length = 0;
    await host.request("assign_role", { userId: pat.userId, role: "moderator" }, "role_assigned");
    await sleep(80);
    assert.equal(sfu.lastMicPolicy(pat.userId).allowed, true);
    await host.request("assign_role", { userId: pat.userId, role: "participant" }, "role_assigned");
    await sleep(80);
    assert.equal(sfu.lastMicPolicy(pat.userId).allowed, false);
    assert.equal(who(roomId, pat.userId).serverMuted, true);
  });
});

describe("individual mute / unmute", () => {
  test("host and moderator can mute one participant; only that person is affected; unmute restores", async () => {
    const { roomId, host, mod, pat, guest } = await scene();
    for (const c of [pat.client, guest.client]) await joinCall(c);
    mod.client.emit("call_mute", { userId: pat.userId });
    await pat.client.waitFor("call_forced_mute", { where: (e) => e.allowed === false });
    assert.equal(sfu.lastMicPolicy(pat.userId).allowed, false);
    assert.equal(who(roomId, guest.userId).serverMuted, false);
    await guest.client.expectNone("call_forced_mute", { ms: 80 });
    host.emit("call_unmute", { userId: pat.userId });
    await pat.client.waitFor("call_forced_mute", { where: (e) => e.allowed === true });
    assert.equal(who(roomId, pat.userId).serverMuted, false);
    host.emit("call_mute", { userId: guest.userId });
    await guest.client.waitFor("call_forced_mute", { where: (e) => e.allowed === false });
  });

  test("an individual mute survives leaving the call and the room (no mute-evasion by rejoining)", async () => {
    const { roomId, host, pat } = await scene();
    await joinCall(pat.client);
    host.emit("call_mute", { userId: pat.userId });
    await pat.client.waitFor("call_forced_mute", { where: (e) => e.allowed === false });
    pat.client.emit("leave_room");
    await host.waitFor("user_left", { where: (e) => e.userId === pat.userId });
    const back = await pat.actor.enter(roomId);
    assert.equal((await joinCall(back)).micAllowed, false);
  });

  test("muting someone not currently in the call records it (applies when they join)", async () => {
    const { roomId, host, pat } = await scene();
    host.emit("call_mute", { userId: pat.userId });
    await host.waitFor("call_state", { where: (s) => s.participants.find((p) => p.id === pat.userId).serverMuted });
    assert.equal((await joinCall(pat.client)).micAllowed, false);
  });
});

describe("unauthorized and invalid moderation attempts", () => {
  test("participants and guests cannot use ANY moderation event; nothing changes at the media server", async () => {
    const { roomId, pat, guest, mod } = await scene();
    await joinCall(pat.client); await joinCall(mod.client);
    const policyBefore = sfu.micPolicy.length, removedBefore = sfu.removed.length;
    for (const c of [pat.client, guest.client]) {
      for (const [ev, payload] of [["call_mute_all"], ["call_unmute_all"], ["call_mute", { userId: mod.userId }], ["call_unmute", { userId: mod.userId }], ["call_remove", { userId: mod.userId }], ["call_allow", { userId: mod.userId }]]) {
        assert.equal(await errorCode(c, ev, payload), "NOT_AUTHORIZED", ev);
      }
    }
    assert.deepEqual([sfu.micPolicy.length, sfu.removed.length], [policyBefore, removedBefore]);
    assert.equal(roomOf(roomId).callModeration.micLockAll, false);
    assert.equal(roomOf(roomId).callModeration.blocked.size, 0);
  });

  test("a moderator cannot moderate the host or another moderator; nobody can target themselves or the owner (as acting host)", async () => {
    const { host, mod, hostId } = await scene();
    assert.equal(await errorCode(mod.client, "call_mute", { userId: hostId }), "NOT_AUTHORIZED");
    assert.equal(await errorCode(mod.client, "call_remove", { userId: hostId }), "NOT_AUTHORIZED");
    assert.equal(await errorCode(mod.client, "call_mute", { userId: mod.userId }), "CANNOT_ACT_ON_SELF");
    assert.equal(await errorCode(host, "call_remove", { userId: hostId }), "CANNOT_ACT_ON_SELF");
    assert.equal(await errorCode(host, "call_mute", { userId: "nobody" }), "PARTICIPANT_NOT_FOUND");
    for (const bad of [{}, { userId: 5 }, { userId: "" }, { userId: "x".repeat(65) }, { userId: null }]) assert.equal(await errorCode(host, "call_mute", bad), "INVALID_PAYLOAD");
  });

  test("moderators cannot moderate a fellow moderator; the host can", async () => {
    const r = await createRoomWithHost(server, "Host");
    const m1 = await joinAsUser(server, r.roomId, "M1"), m2 = await joinAsUser(server, r.roomId, "M2");
    for (const m of [m1, m2]) await r.host.request("assign_role", { userId: m.userId, role: "moderator" }, "role_assigned", { where: (e) => e.userId === m.userId });
    assert.equal(await errorCode(m1.client, "call_mute", { userId: m2.userId }), "NOT_AUTHORIZED");
    const since = r.host.mark();
    r.host.emit("call_mute", { userId: m2.userId }); // moderators can be individually muted by the host only
    await r.host.waitFor("call_state", { since });
    assert.equal(roomOf(r.roomId).callModeration.muted.has(m2.userId), true);
    assert.equal(roomOf(r.roomId).callModeration.canSpeak(roomOf(r.roomId).getParticipant(m2.userId)), true, "...but moderators are exempt, so it has no effect on them");
  });

  test("the SFU being unreachable does not lose the mute: it is recorded, the target is told, and the moderator is warned", async () => {
    const { roomId, host, pat } = await scene();
    await joinCall(pat.client);
    sfu.failing = true;
    try {
      const since = host.mark();
      host.emit("call_mute", { userId: pat.userId });
      const warn = await host.waitFor("error_event", { since });
      assert.equal(warn.code, "CALL_UNAVAILABLE");
      await pat.client.waitFor("call_forced_mute", { where: (e) => e.allowed === false });
    } finally { sfu.failing = false; }
    assert.equal(roomOf(roomId).callModeration.muted.has(pat.userId), true);
    assert.equal(sfu.tokens.length > 0 && (await joinCall(pat.client)).micAllowed, false, "enforced via the token on the next join");
  });
});

describe("removing a participant from the call", () => {
  test("remove: the media session ends, they are told, they stay in the room, and cannot rejoin the call until allowed", async () => {
    const { roomId, host, mod, pat } = await scene();
    await joinCall(pat.client);
    sfu.removed.length = 0;
    mod.client.emit("call_remove", { userId: pat.userId });
    const ended = await pat.client.waitFor("call_ended");
    assert.equal(ended.reason, "removed");
    assert.deepEqual(sfu.removed, [{ roomName: callName(roomId), identity: pat.userId }]);
    assert.deepEqual([who(roomId, pat.userId).inCall, who(roomId, pat.userId).blocked, roomOf(roomId).getParticipant(pat.userId).online], [false, true, true]);
    assert.equal(await errorCode(pat.client, "call_join"), "CALL_BLOCKED");
    host.emit("call_allow", { userId: pat.userId });
    await host.waitFor("call_state", { where: (s) => !s.participants.find((p) => p.id === pat.userId).blocked });
    assert.ok((await joinCall(pat.client)).token);
  });

  test("removing someone from the ROOM also ends their media session", async () => {
    const { roomId, host, pat } = await scene();
    await joinCall(pat.client);
    sfu.removed.length = 0;
    await host.request("remove_participant", { userId: pat.userId }, "participant_removed");
    await sleep(60);
    assert.deepEqual(sfu.removed, [{ roomName: callName(roomId), identity: pat.userId }]);
    assert.equal(snap(roomId).participants.some((p) => p.id === pat.userId), false);
  });

  test("leaving the room (leave_room) ends the media session", async () => {
    const { roomId, host, pat } = await scene();
    await joinCall(pat.client);
    sfu.removed.length = 0;
    pat.client.emit("leave_room");
    await host.waitFor("user_left", { where: (e) => e.userId === pat.userId });
    await sleep(60);
    assert.equal(sfu.removed.length, 1);
    assert.equal(server.ctx.calls.sessions.get(roomId)?.has(pat.userId) ?? false, false);
  });
});

describe("disconnect and reconnect", () => {
  test("an unexpected disconnect is shown as 'reconnecting', devices read off, and the session is cleaned up after the grace period", async () => {
    const { roomId, host, pat } = await scene();
    await joinCall(pat.client);
    pat.client.emit("call_media_state", { mic: true, camera: true });
    await host.waitFor("call_state", { where: (s) => s.participants.find((p) => p.id === pat.userId)?.mic });
    sfu.removed.length = 0;
    pat.client.close(); // network drop: no call_leave
    const st = await host.waitFor("call_state", { where: (s) => { const p = s.participants.find((x) => x.id === pat.userId); return p.inCall && !p.connected; } });
    const p = st.participants.find((x) => x.id === pat.userId);
    assert.deepEqual([p.mic, p.camera], [false, false]);
    await sleep(900); // CALL_RECONNECT_GRACE_SECONDS = 0.5
    assert.equal(who(roomId, pat.userId).inCall, false);
    assert.deepEqual(sfu.removed, [{ roomName: callName(roomId), identity: pat.userId }]);
    assert.equal(roomOf(roomId).getParticipant(pat.userId).online, false, "still in the room (room grace is longer): only the media session was reclaimed");
  });

  test("reconnecting within the grace period restores the session safely: fresh token, devices OFF, moderation intact", async () => {
    const { roomId, host, pat } = await scene();
    await joinCall(pat.client);
    host.emit("call_mute", { userId: pat.userId });
    await pat.client.waitFor("call_forced_mute", { where: (e) => e.allowed === false });
    pat.client.close();
    await host.waitFor("call_state", { where: (s) => { const p = s.participants.find((x) => x.id === pat.userId); return p.inCall && !p.connected; } });
    const back = await pat.actor.enter(roomId);
    const snapshot = await back.request("call_get_state", undefined, "call_state");
    assert.equal(snapshot.participants.find((p) => p.id === pat.userId).inCall, true, "the client learns it was in the call and can rejoin");
    const creds = await joinCall(back);
    assert.equal(creds.micAllowed, false, "the mute still applies after reconnecting");
    const me = who(roomId, pat.userId);
    assert.deepEqual([me.connected, me.mic, me.camera], [true, false, false]);
    await sleep(800);
    assert.equal(who(roomId, pat.userId).inCall, true, "the grace timer was cancelled by the reconnect");
  });

  test("a second device/tab joining the call replaces the first session instead of duplicating the participant", async () => {
    const { roomId, pat } = await scene();
    await joinCall(pat.client);
    const second = await pat.actor.enter(roomId);
    await joinCall(second);
    assert.equal(snap(roomId).participants.filter((p) => p.id === pat.userId).length, 1);
    assert.equal(server.ctx.calls.sessions.get(roomId).size, 1);
  });
});

describe("room deletion and media cleanup", () => {
  test("deleting the room ends the media room at the SFU and forgets every session", async () => {
    const { roomId, pat, host } = await scene();
    await joinCall(pat.client); await joinCall(host);
    const name = callName(roomId);
    server.roomManager.deleteRoom(roomId);
    await sleep(60);
    assert.ok(sfu.deletedRooms.includes(name));
    assert.equal(server.ctx.calls.sessions.has(roomId), false);
  });

  test("an idle, abandoned room is reclaimed by the sweeper and its media room is deleted", async () => {
    const r = await createRoomWithHost(server, "Solo");
    await joinCall(r.host);
    const name = callName(r.roomId);
    r.host.close();
    for (let i = 0; i < 80 && server.roomManager.hasRoom(r.roomId); i++) await sleep(100); // room grace is 2s + idle/empty ttl
    assert.equal(server.roomManager.hasRoom(r.roomId), false);
    assert.ok(sfu.deletedRooms.includes(name));
  });

  test("a cleanup failure at the media server never breaks room operations", async () => {
    const { roomId, pat } = await scene();
    await joinCall(pat.client);
    sfu.failing = true;
    try { server.roomManager.deleteRoom(roomId); await sleep(60); } finally { sfu.failing = false; }
    assert.equal(server.roomManager.hasRoom(roomId), false);
  });

  test("media-room names are per room and unguessable-by-reuse: a recreated code gets a different media room", async () => {
    const a = await createRoomWithHost(server, "A");
    const nameA = callName(a.roomId);
    assert.match(nameA, /^wp_/);
    const b = await createRoomWithHost(server, "B");
    assert.notEqual(callName(b.roomId), nameA);
  });
});

describe("existing behaviour is untouched", () => {
  test("playback, chat and roles still work while a call is running", async () => {
    const { host, pat } = await scene();
    await joinCall(host); await joinCall(pat.client);
    await host.request("change_video", { url: "dQw4w9WgXcQ" }, "sync_state", { where: (e) => e.reason === "change_video" });
    const s = await host.request("play", {}, "sync_state", { where: (e) => e.reason === "play" });
    assert.equal(s.playing, true);
    const m = await pat.client.request("send_message", { message: "hello during call" }, "new_message");
    assert.match(JSON.stringify(m), /hello during call/);
    const since = pat.client.mark();
    pat.client.socket.emit("play"); // still NOT_AUTHORIZED for a plain participant
    assert.equal((await pat.client.waitFor("error_event", { since })).code, "NOT_AUTHORIZED");
  });
});
