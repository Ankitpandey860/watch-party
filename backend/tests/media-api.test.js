// Media discovery HTTP API, run against the real app with a MOCK provider manifest (no network).
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer, createRoomWithHost, joinAsParticipant } from "./_helpers/harness.js";
import { fakeAdapter, entry, SRC } from "./_helpers/mediaFakes.js";

const film = (mediaId, title) => ({ mediaId, title, description: `About ${title}`, year: 2001, posterUrl: `https://img.example.test/${mediaId}.jpg` });
const MOCK_HOST_URL = "https://files.mock-media.test/clips/metropolis.mp4";
const boom = fakeAdapter({ create: () => ({ async search() { throw new Error("kaboom"); }, async getDetails() { throw new Error("kaboom"); }, async getStreams() { throw new Error("kaboom"); } }) });

let server, user;
before(async () => {
  server = await startServer({
    env: { RL_MEDIA_PER_PRINCIPAL: "100000" },
    contextOptions: {
      mediaEnv: {},
      mediaManifest: [
        entry("mock", { ...fakeAdapter({ items: [film("m1", "Metropolis"), film("m2", "Metropolis Again")], sources: [{ ...SRC, playbackUrl: MOCK_HOST_URL }] }), playbackHosts: ["files.mock-media.test"] }, { priority: 1 }),
        entry("broken", boom, { priority: 2 }),
        entry("off", fakeAdapter({ items: [film("o1", "Metropolis Off")] }), { priority: 3, enabled: false }),
      ],
    },
  });
  user = await server.actor().signIn("viewer", "Viewer");
});
after(async () => server.close());

describe("authentication", () => {
  test("every media route needs a session", async () => {
    for (const p of ["/media/providers", "/media/search?q=a", "/media/mock/m1", "/media/mock/m1/sources"]) {
      assert.equal((await server.rest("GET", p)).status, 401, p);
    }
  });
  test("guests (invite-link identity) can browse", async () => {
    const { roomId } = await createRoomWithHost(server, "Host");
    const g = await joinAsParticipant(server, roomId, "Guest");
    assert.equal((await g.actor.rest("GET", "/media/search?q=metropolis")).status, 200);
  });
});

describe("providers + search", () => {
  test("GET /media/providers lists configured providers and their status, without internals", async () => {
    const { status, body } = await user.rest("GET", "/media/providers");
    assert.equal(status, 200);
    assert.deepEqual(body.providers.map((p) => [p.id, p.status]), [["mock", "ready"], ["broken", "ready"], ["off", "disabled"]]);
    assert.deepEqual(Object.keys(body.providers[0]).sort(), ["available", "capabilities", "displayName", "id", "status"]);
  });

  test("search returns standardized items from healthy providers and flags the failing one", async () => {
    const { status, body } = await user.rest("GET", "/media/search?q=metropolis");
    assert.equal(status, 200);
    assert.deepEqual(body.results.map((r) => r.id), ["mock:m1", "mock:m2"]);
    assert.equal(body.partial, true);
    assert.equal(body.providers.find((p) => p.id === "broken").ok, false);
    assert.ok(!JSON.stringify(body).includes("kaboom"));
    assert.ok(!body.providers.some((p) => p.id === "off"), "disabled provider is not queried");
  });

  test("provider filter, type filter, paging echo", async () => {
    const r = await user.rest("GET", "/media/search?q=metropolis&providers=mock&type=movie&page=1&limit=1");
    assert.equal(r.status, 200);
    assert.equal(r.body.partial, false);
    const tv = await user.rest("GET", "/media/search?q=metropolis&providers=mock&type=tv");
    assert.equal(tv.status, 200);
  });

  test("a query nothing matches is an empty list, not an error", async () => {
    const { status, body } = await user.rest("GET", "/media/search?q=zzzzqqqq&providers=mock");
    assert.deepEqual([status, body.results], [200, []]);
  });

  test("invalid input -> 400 INVALID_PAYLOAD", async () => {
    for (const q of ["", "q=", "q=" + "a".repeat(101), "q=a&page=0", "q=a&limit=999", "q=a&type=podcast", "q=a&providers=Bad%20Id", "q[]=a"]) {
      const r = await user.rest("GET", `/media/search?${q}`);
      assert.deepEqual([r.status, r.body.error.code], [400, "INVALID_PAYLOAD"], q);
    }
  });

  test("when every queried provider fails -> 503 MEDIA_UNAVAILABLE", async () => {
    const r = await user.rest("GET", "/media/search?q=x&providers=broken");
    assert.deepEqual([r.status, r.body.error.code], [503, "MEDIA_UNAVAILABLE"]);
  });
});

describe("details + sources", () => {
  test("details", async () => {
    const { status, body } = await user.rest("GET", "/media/mock/m1");
    assert.equal(status, 200);
    assert.equal(body.item.title, "Metropolis");
    assert.equal(body.item.id, "mock:m1");
  });
  test("sources carry authorization info", async () => {
    const { body } = await user.rest("GET", "/media/mock/m1/sources");
    assert.deepEqual(body.sources.map((s) => [s.playbackUrl, s.authorization.basis]), [[MOCK_HOST_URL, "public-domain"]]);
  });
  test("unknown / disabled provider or title -> 404; malformed ids -> 400; provider failure -> 503", async () => {
    assert.equal((await user.rest("GET", "/media/ghost/x")).status, 404);
    assert.equal((await user.rest("GET", "/media/off/o1")).status, 404);
    assert.equal((await user.rest("GET", "/media/mock/missing")).status, 404);
    assert.equal((await user.rest("GET", "/media/Bad-Id/x")).status, 400);
    assert.equal((await user.rest("GET", "/media/mock/has%20space")).status, 400);
    assert.equal((await user.rest("GET", "/media/broken/x")).status, 503);
  });
});

describe("sharing to a room reuses existing room authorization", () => {
  test("host shares a media source via change_video; the direct host allowlist came from the provider", async () => {
    const { roomId, host } = await createRoomWithHost(server, "Host");
    const s = await host.request("change_video", { url: MOCK_HOST_URL }, "sync_state", { where: (e) => e.reason === "change_video" });
    assert.deepEqual([s.provider, s.videoId], ["direct", MOCK_HOST_URL]);
    assert.equal(server.roomManager.getRoom(roomId).currentVideo.provider, "direct");
  });
  test("a participant still cannot share (NOT_AUTHORIZED) and nothing changes", async () => {
    const { roomId, host } = await createRoomWithHost(server, "Host");
    const v = await joinAsParticipant(server, roomId, "Viewer");
    const since = v.client.mark();
    v.client.emit("change_video", { url: MOCK_HOST_URL });
    assert.equal((await v.client.waitFor("error_event", { since })).code, "NOT_AUTHORIZED");
    await host.expectNone("sync_state", { ms: 100 });
  });
  test("a direct link to a host no provider declared is refused with an explanation", async () => {
    const { host } = await createRoomWithHost(server, "Host");
    const e = await host.request("change_video", { url: "https://evil.example.org/x.mp4" }, "error_event");
    assert.match(e.message, /authorized media source/);
  });
});

describe("rate limiting", () => {
  test("media routes are limited per principal", async () => {
    const s = await startServer({ env: { RL_MEDIA_PER_PRINCIPAL: "3" }, contextOptions: { mediaEnv: {}, mediaManifest: [entry("mock", fakeAdapter())] } });
    try {
      const a = await s.actor().signIn("rl");
      const codes = [];
      for (let i = 0; i < 5; i++) codes.push((await a.rest("GET", "/media/providers")).status);
      assert.deepEqual(codes, [200, 200, 200, 429, 429]);
    } finally { await s.close(); }
  });
});
