// The extensible provider architecture: registration, enable/disable, add/remove, failure isolation,
// standardized responses. Pure unit tests with fake providers; no network, no server.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { ProviderRegistry, DuplicateProviderError } from "../src/media/ProviderRegistry.js";
import { MediaService } from "../src/media/MediaService.js";
import { createMediaModule } from "../src/media/index.js";
import { MEDIA_PROVIDERS } from "../src/media/providers.manifest.js";
import { ProviderContractError, assertAdapterModule } from "../src/media/contract.js";
import { normalizeItem, normalizeSource, cleanText, safeHttpsUrl, normalizeYear, parseGlobalId } from "../src/media/normalize.js";
import { fakeAdapter, entry, SRC, makeRegistry, makeService, silentLogger } from "./_helpers/mediaFakes.js";

const film = (mediaId, title, extra = {}) => ({ mediaId, title, description: `About ${title}`, year: 1999, posterUrl: `https://img.example.test/${mediaId}.jpg`, mediaType: "movie", ...extra });

describe("registration", () => {
  test("registers providers and lists them by priority with their configuration", () => {
    const reg = makeRegistry([
      entry("later", fakeAdapter(), { priority: 50 }),
      entry("first", fakeAdapter(), { priority: 5 }),
      entry("default_priority", fakeAdapter()),
    ]);
    assert.deepEqual(reg.list().map((p) => p.id), ["first", "later", "default_priority"]);
    const p = reg.list()[0];
    assert.deepEqual([p.id, p.displayName, p.enabled, p.priority], ["first", "Provider first", true, 5]);
    assert.deepEqual(p.capabilities, { search: true, details: true, streams: true, mediaTypes: ["movie", "tv"] });
  });

  test("a duplicate id is refused and the original is untouched", () => {
    const reg = makeRegistry([entry("a", fakeAdapter({ items: [film("1", "Original")] }))]);
    assert.throws(() => reg.register(entry("a", fakeAdapter())), DuplicateProviderError);
    assert.equal(reg.list().length, 1);
  });

  test("invalid registrations are refused with a clear error", () => {
    const reg = makeRegistry();
    assert.throws(() => reg.register(entry("Bad-ID", fakeAdapter())), ProviderContractError);
    assert.throws(() => reg.register({ adapter: fakeAdapter(), config: { id: "x" } }), /displayName/);
    assert.throws(() => reg.register(entry("y", { create() {} })), /requiredEnv/);
    assert.throws(() => reg.register(entry("z", { ...fakeAdapter(), capabilities: { mediaTypes: ["podcast"] } })), /mediaTypes/);
    assert.throws(() => assertAdapterModule(null), ProviderContractError);
  });

  test("a provider that declares a capability but lacks the method fails initialisation, isolated", async () => {
    const liar = fakeAdapter({ create: () => ({ async search() { return { items: [] }; } }) }); // claims details+streams, implements neither
    const reg = makeRegistry([entry("liar", liar), entry("honest", fakeAdapter({ items: [film("1", "Heat")] }))]);
    const out = await makeService(reg).search({ query: "heat" });
    assert.equal(out.providers.find((p) => p.id === "liar").error, "INIT_FAILED");
    assert.equal(out.results.length, 1);
  });
});

describe("enable / disable / remove", () => {
  const build = () => makeRegistry([
    entry("a", fakeAdapter({ items: [film("a1", "Alien")] }), { priority: 1 }),
    entry("b", fakeAdapter({ items: [film("b1", "Aliens")] }), { priority: 2 }),
  ]);

  test("disabled providers are not queried and are reported as disabled; re-enabling restores them", async () => {
    const reg = build();
    const svc = makeService(reg);
    assert.deepEqual((await svc.search({ query: "alien" })).results.map((r) => r.id), ["a:a1", "b:b1"]);
    reg.setEnabled("a", false);
    const out = await svc.search({ query: "alien" });
    assert.deepEqual(out.results.map((r) => r.id), ["b:b1"]);
    assert.equal(out.providers.some((p) => p.id === "a"), false, "a disabled provider is not even attempted");
    assert.equal(reg.list().find((p) => p.id === "a").status, "disabled");
    reg.setEnabled("a", true);
    assert.equal((await svc.search({ query: "alien" })).results.length, 2);
  });

  test("a disabled provider's details/sources are refused as 'turned off'", async () => {
    const reg = build(); reg.setEnabled("a", false);
    await assert.rejects(() => makeService(reg).getDetails("a", "a1"), { code: "MEDIA_NOT_FOUND" });
  });

  test("removing a provider needs only unregistering it: nothing else changes", async () => {
    const reg = build();
    const svc = makeService(reg);
    assert.equal(reg.unregister("a"), true);
    assert.equal(reg.unregister("a"), false);
    assert.equal(reg.has("a"), false);
    assert.deepEqual((await svc.search({ query: "alien" })).results.map((r) => r.id), ["b:b1"]);
    await assert.rejects(() => svc.getDetails("a", "a1"), { code: "MEDIA_NOT_FOUND" });
  });

  test("a provider registered AFTER the service exists is picked up (adding a mock provider)", async () => {
    const reg = build();
    const svc = makeService(reg);
    reg.register(entry("mock", fakeAdapter({ items: [film("m1", "Alien Mock")], sources: [SRC] }), { priority: 3 }));
    const out = await svc.search({ query: "alien" });
    assert.deepEqual(out.results.map((r) => r.id), ["a:a1", "b:b1", "mock:m1"]);
    assert.equal((await svc.getSources("mock", "m1"))[0].playbackUrl, SRC.playbackUrl);
  });

  test("the search cache never serves results across a provider-set change", async () => {
    const reg = build();
    const svc = new MediaService({ registry: reg, cacheTtlMs: 60_000 });
    assert.equal((await svc.search({ query: "alien" })).results.length, 2);
    reg.setEnabled("b", false);
    assert.equal((await svc.search({ query: "alien" })).results.length, 1);
  });
});

describe("environment requirements and deploy-time overrides", () => {
  test("a provider whose required env is missing is 'unconfigured' (names only, never values) and is skipped", async () => {
    const reg = new ProviderRegistry({ env: {}, logger: silentLogger });
    reg.register(entry("keyed", fakeAdapter({ requiredEnv: ["KEYED_API_KEY"], items: [film("1", "Heat")] })));
    reg.register(entry("open", fakeAdapter({ items: [film("2", "Heat 2")] })));
    const p = reg.list().find((x) => x.id === "keyed");
    assert.deepEqual([p.status, p.available, p.missingEnv], ["unconfigured", false, ["KEYED_API_KEY"]]);
    const out = await makeService(reg).search({ query: "heat" });
    assert.deepEqual(out.results.map((r) => r.id), ["open:2"]);
    assert.equal(out.providers.find((x) => x.id === "keyed").error, "UNCONFIGURED");
  });

  test("an adapter receives ONLY the environment variables it declared", async () => {
    let seen;
    const reg = new ProviderRegistry({ env: { MY_KEY: "k", MY_OPT: "o", SESSION_SECRET: "top-secret", DATABASE_URL: "postgres://x" }, logger: silentLogger });
    reg.register(entry("p", fakeAdapter({ requiredEnv: ["MY_KEY"], optionalEnv: ["MY_OPT", "NOT_SET"], create: ({ env }) => { seen = env; return { async search() { return { items: [] }; }, async getDetails() { return null; }, async getStreams() { return []; } }; } })));
    await reg.initialize();
    assert.deepEqual(seen, { MY_KEY: "k", MY_OPT: "o" });
  });

  test("MEDIA_PROVIDERS enables only the listed providers; MEDIA_PROVIDERS_DISABLED switches some off; no code change", () => {
    const manifest = [entry("a", fakeAdapter()), entry("b", fakeAdapter()), entry("c", fakeAdapter())];
    const on = (env) => createMediaModule({ manifest, env, logger: silentLogger }).registry.list().filter((p) => p.enabled).map((p) => p.id).sort();
    assert.deepEqual(on({}), ["a", "b", "c"]);
    assert.deepEqual(on({ MEDIA_PROVIDERS: "b, c" }), ["b", "c"]);
    assert.deepEqual(on({ MEDIA_PROVIDERS_DISABLED: "a" }), ["b", "c"]);
    assert.deepEqual(on({ MEDIA_PROVIDERS: "a,b", MEDIA_PROVIDERS_DISABLED: "b" }), ["a"]);
  });

  test("manifest entries can start disabled", () => {
    const reg = createMediaModule({ manifest: [entry("off", fakeAdapter(), { enabled: false })], env: {}, logger: silentLogger }).registry;
    assert.equal(reg.isEnabled("off"), false);
  });

  test("the shipped manifest is valid, unique, and registers cleanly", () => {
    const { registry } = createMediaModule({ env: {}, logger: silentLogger });
    assert.equal(registry.list().length, MEDIA_PROVIDERS.length);
    assert.ok(registry.list().some((p) => p.id === "internet_archive"));
  });
});

describe("failure isolation", () => {
  const good = () => entry("good", fakeAdapter({ items: [film("g1", "Metropolis")] }), { priority: 1 });

  test("a provider that throws does not affect the others, and the response says which failed", async () => {
    const boom = fakeAdapter({ create: () => ({ async search() { throw Object.assign(new Error("secret internal detail with key=abc123"), { code: "UPSTREAM_500" }); }, async getDetails() {}, async getStreams() {} }) });
    const out = await makeService(makeRegistry([good(), entry("boom", boom, { priority: 2 })])).search({ query: "metropolis" });
    assert.deepEqual(out.results.map((r) => r.id), ["good:g1"]);
    assert.equal(out.partial, true);
    const failed = out.providers.find((p) => p.id === "boom");
    assert.deepEqual([failed.ok, failed.error], [false, "UPSTREAM_500"]);
    assert.ok(!JSON.stringify(out).includes("abc123"), "provider error text never reaches the client");
  });

  test("a provider that hangs is cut off at the timeout; the fast one still answers promptly", async () => {
    const slow = fakeAdapter({ create: () => ({ search: () => new Promise(() => {}), async getDetails() {}, async getStreams() {} }) });
    const reg = makeRegistry([good(), entry("slow", slow, { priority: 2 })], { timeoutMs: 80 });
    const t0 = Date.now();
    const out = await makeService(reg).search({ query: "metropolis" });
    assert.ok(Date.now() - t0 < 1000);
    assert.equal(out.providers.find((p) => p.id === "slow").error, "TIMEOUT");
    assert.equal(out.results.length, 1);
  });

  test("the timeout aborts the provider's signal so its fetch can be cancelled", async () => {
    let signal;
    const reg = makeRegistry([entry("s", fakeAdapter({ create: () => ({ search: (q, o) => { signal = o.signal; return new Promise(() => {}); }, async getDetails() {}, async getStreams() {} }) }))], { timeoutMs: 50 });
    await reg.invoke("s", "search", ["x"]);
    assert.equal(signal.aborted, true);
  });

  test("a provider whose create() throws is 'failed' (isolated), and is retried only after a cool-down", async () => {
    let attempts = 0, clock = 1000;
    const flaky = fakeAdapter({ create: () => { attempts++; if (attempts === 1) throw Object.assign(new Error("boom"), { code: "BAD_CONFIG" }); return { async search() { return { items: [film("f1", "Fixed")] }; }, async getDetails() {}, async getStreams() {} }; } });
    const reg = makeRegistry([good(), entry("flaky", flaky, { priority: 2 })], { now: () => clock });
    const svc = makeService(reg, { now: () => clock });
    let out = await svc.search({ query: "metropolis" });
    assert.equal(out.providers.find((p) => p.id === "flaky").error, "INIT_FAILED");
    assert.equal(reg.list().find((p) => p.id === "flaky").status, "failed");
    out = await svc.search({ query: "fixed" }); // still inside the cool-down: not retried
    assert.equal(attempts, 1);
    clock += 31_000;
    out = await svc.search({ query: "fixed" });
    assert.equal(attempts, 2);
    assert.deepEqual(out.results.map((r) => r.id), ["flaky:f1"]);
  });

  test("when EVERY provider fails the caller gets MEDIA_UNAVAILABLE (503) with per-provider reasons; degraded results are not cached", async () => {
    const down = (id) => entry(id, fakeAdapter({ create: () => ({ async search() { throw new Error("x"); }, async getDetails() {}, async getStreams() {} }) }));
    const svc = new MediaService({ registry: makeRegistry([down("a"), down("b")]), cacheTtlMs: 60_000 });
    await assert.rejects(() => svc.search({ query: "x" }), (e) => e.code === "MEDIA_UNAVAILABLE" && e.statusCode === 503 && e.extra.providers.length === 2);

    let calls = 0;
    const flaky = fakeAdapter({ create: () => ({ async search() { calls++; if (calls === 1) throw new Error("x"); return { items: [film("1", "Heat")] }; }, async getDetails() {}, async getStreams() {} }) });
    const svc2 = new MediaService({ registry: makeRegistry([entry("ok", fakeAdapter({ items: [film("2", "Heat 2")] })), entry("flaky", flaky)]), cacheTtlMs: 60_000 });
    assert.equal((await svc2.search({ query: "heat" })).partial, true);
    assert.equal((await svc2.search({ query: "heat" })).partial, false, "the degraded answer was not cached");
  });

  test("garbage from a provider (wrong shapes, missing titles, bad URLs) is dropped, not propagated", async () => {
    const junk = fakeAdapter({ create: () => ({ async search() { return { items: [null, 5, "str", { title: "no id" }, { mediaId: "ok-1" }, { mediaId: "has space", title: "x" }, { mediaId: "good-1", title: "Good", posterUrl: "javascript:alert(1)" }] }; }, async getDetails() {}, async getStreams() {} }) });
    const out = await makeService(makeRegistry([entry("junk", junk)])).search({ query: "q" });
    assert.deepEqual(out.results.map((r) => r.id), ["junk:good-1"]);
    assert.equal(out.results[0].posterUrl, null);
    const notArray = fakeAdapter({ create: () => ({ async search() { return "nonsense"; }, async getDetails() {}, async getStreams() {} }) });
    assert.deepEqual((await makeService(makeRegistry([entry("n", notArray)])).search({ query: "q" })).results, []);
  });

  test("a provider without a capability is reported as unsupported for that call, others unaffected", async () => {
    const noStreams = fakeAdapter({ caps: { streams: false }, create: () => ({ async search() { return { items: [] }; }, async getDetails() { return film("1", "X"); } }) });
    const svc = makeService(makeRegistry([entry("ns", noStreams)]));
    await assert.rejects(() => svc.getSources("ns", "1"), { code: "UNSUPPORTED_MEDIA" });
    assert.equal((await svc.getDetails("ns", "1")).title, "X");
  });
});

describe("standardized response format", () => {
  test("every provider's output is normalised to the same MediaItem shape", async () => {
    const odd = fakeAdapter({ items: [{ id: "x1", title: "<b>Odd</b> Film &amp; Co", description: ["<p>Para one.</p>", "Para two."], date: "1931-05-01", posterUrl: "https://img.example.test/p.jpg", mediaType: "tv" }] });
    const plain = fakeAdapter({ items: [film("p1", "Odd Plain")] });
    const out = await makeService(makeRegistry([entry("odd", odd, { priority: 1 }), entry("plain", plain, { priority: 2 })])).search({ query: "odd" });
    for (const item of out.results) assert.deepEqual(Object.keys(item).sort(), ["description", "id", "mediaId", "mediaType", "posterUrl", "providerId", "releaseYear", "title"]);
    assert.deepEqual(out.results[0], { id: "odd:x1", providerId: "odd", mediaId: "x1", title: "Odd Film & Co", description: "Para one. Para two.", posterUrl: "https://img.example.test/p.jpg", releaseYear: 1931, mediaType: "tv" });
  });

  test("sources are normalised and ONLY authorized ones survive (central enforcement)", async () => {
    const sources = [
      SRC,
      { label: "No basis", playbackUrl: "https://media.example.test/b.mp4" },
      { label: "Bad basis", playbackUrl: "https://media.example.test/c.mp4", authorization: { basis: "pirated" } },
      { label: "Insecure", playbackUrl: "http://media.example.test/d.mp4", authorization: { basis: "user-owned" } },
      { label: "Creds", playbackUrl: "https://u:p@media.example.test/e.mp4", authorization: { basis: "user-owned" } },
      { label: "Owned", url: "https://media.example.test/f.mp4", quality: "1080p", mimeType: "video/mp4", authorization: { basis: "user-owned", license: "Mine", licenseUrl: "https://example.test/l", attribution: "Me" } },
    ];
    const svc = makeService(makeRegistry([entry("p", fakeAdapter({ items: [film("1", "T")], sources }))]));
    const out = await svc.getSources("p", "1");
    assert.deepEqual(out.map((s) => s.label), ["HD", "Owned"]);
    assert.deepEqual(out[1], { id: "p-5", label: "Owned", playbackUrl: "https://media.example.test/f.mp4", authorization: { basis: "user-owned", license: "Mine", licenseUrl: "https://example.test/l", attribution: "Me" }, quality: "1080p", mimeType: "video/mp4" });
  });

  test("normaliser helpers", () => {
    assert.equal(cleanText("<script>x()</script>Hi<br>there", 50), "Hi there");
    assert.equal(cleanText("a".repeat(30), 10).length, 10);
    assert.equal(safeHttpsUrl("http://x.test/a"), null);
    assert.equal(safeHttpsUrl("https://x.test/a b").includes(" "), false);
    assert.equal(normalizeYear("1968-10-01"), 1968);
    assert.equal(normalizeYear(["2001"]), 2001);
    assert.equal(normalizeYear("year 3021", 12), null);
    assert.deepEqual(parseGlobalId("internet_archive:night_of_the_living_dead"), { providerId: "internet_archive", mediaId: "night_of_the_living_dead" });
    assert.equal(parseGlobalId("nocolon"), null);
    assert.equal(normalizeItem({ mediaId: "a", title: "  " }, "p"), null);
    assert.equal(normalizeSource({ url: "https://x.test/v.mp4" }, "p"), null);
  });
});

describe("MediaService depends ONLY on the registry", () => {
  test("it works with any object that offers the registry's methods (no provider classes involved)", async () => {
    const stub = {
      list: () => [{ id: "stub", displayName: "Stub" }],
      enabled: () => [{ id: "stub" }],
      has: (id) => id === "stub",
      invokeAll: async () => [{ providerId: "stub", ok: true, value: { items: [film("s1", "Stubbed")] }, ms: 1 }],
      invoke: async () => ({ providerId: "stub", ok: true, value: film("s1", "Stubbed"), ms: 1 }),
    };
    const svc = new MediaService({ registry: stub, cacheTtlMs: 0 });
    assert.equal((await svc.search({ query: "stub" })).results[0].id, "stub:s1");
    assert.equal((await svc.getDetails("stub", "s1")).title, "Stubbed");
  });

  test("source guard: MediaService (and the routes) never import or name a concrete provider", () => {
    for (const file of ["src/media/MediaService.js", "src/routes/mediaRoutes.js", "src/media/ProviderRegistry.js", "src/media/normalize.js", "src/media/contract.js"]) {
      const text = fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
      assert.doesNotMatch(text, /providers\/(internetArchive|userLibrary)/, `${file} imports a concrete provider`);
      assert.doesNotMatch(text, /internet_archive|my_library|archive\.org/i, `${file} mentions a concrete provider`);
    }
  });
});

describe("input validation", () => {
  const svc = makeService(makeRegistry([entry("p", fakeAdapter({ items: [film("1", "Heat")] }))]));
  const bad = (input) => assert.rejects(() => svc.search(input), { code: "INVALID_PAYLOAD" });
  test("rejects empty/oversized/non-string queries and bad paging/type/provider filters", async () => {
    await bad({}); await bad({ query: "" }); await bad({ query: "   " }); await bad({ query: 5 }); await bad({ query: ["a"] });
    await bad({ query: "x".repeat(101) });
    await bad({ query: "a", type: "podcast" }); await bad({ query: "a", page: 0 }); await bad({ query: "a", page: "abc" });
    await bad({ query: "a", limit: 1000 }); await bad({ query: "a", providers: "Bad Id" }); await bad({ query: "a", providers: {} });
  });
  test("control characters are stripped and valid values accepted", async () => {
    const out = await svc.search({ query: "he\u0000a\u0007t", type: "movie", page: "2", limit: "5", providers: "p" });
    assert.equal(out.query, "he a t");
    assert.equal(out.page, 2);
  });
  test("details/sources reject malformed references", async () => {
    for (const [p, m] of [["Bad Id", "1"], ["p", "has space"], ["p", ""], ["p", "../x"], [5, "1"]]) await assert.rejects(() => svc.getDetails(p, m), { code: "INVALID_PAYLOAD" });
    await assert.rejects(() => svc.getDetails("ghost", "1"), { code: "MEDIA_NOT_FOUND" });
    await assert.rejects(() => svc.getDetails("p", "missing"), { code: "MEDIA_NOT_FOUND" });
  });
});
