// Concrete adapters (Internet Archive with a FAKE fetch, user library with a temp catalogue file).
// No network access. The real archive.org was not reachable from the build environment, so adapter
// behaviour against the live service is NOT covered here; see docs/MEDIA_PROVIDERS.md.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createMediaModule } from "../src/media/index.js";
import { searchTerms } from "../src/media/providers/internetArchive.js";
import { silentLogger, fakeArchiveFetch } from "./_helpers/mediaFakes.js";

const archive = (state, env = {}) => {
  const fetchImpl = fakeArchiveFetch(state);
  const mod = createMediaModule({ env, fetchImpl, logger: silentLogger });
  return { svc: mod.service, fetchImpl, registry: mod.registry };
};

describe("Internet Archive adapter (mocked fetch)", () => {
  test("search returns standardized items; ids with unsafe characters are dropped; HTML is stripped", async () => {
    const { svc } = archive();
    const out = await svc.search({ query: "night living", providers: "internet_archive" });
    assert.deepEqual(out.results.map((r) => r.id), ["internet_archive:night_of_the_living_dead"]);
    const r = out.results[0];
    assert.equal(r.title, "Night of the Living Dead");
    assert.equal(r.description, "A classic & scary film");
    assert.equal(r.releaseYear, 1968);
    assert.equal(r.mediaType, "movie");
    assert.equal(r.posterUrl, "https://archive.org/services/img/night_of_the_living_dead");
  });

  test("the query is Lucene-sanitised and restricted items are excluded in the query itself", async () => {
    const { svc, fetchImpl } = archive();
    await svc.search({ query: 'dracula" OR collection:* -x (', providers: "internet_archive" });
    const url = new URL(fetchImpl.calls[0].url);
    assert.equal(url.hostname, "archive.org");
    const q = url.searchParams.get("q");
    assert.match(q, /NOT access-restricted-item:true/);
    assert.doesNotMatch(q, /["*()]\s*OR collection:\*/);
    assert.deepEqual(searchTerms('a"b (c) *d* -e'), ["a", "b", "c", "d", "e"]);
    assert.equal(searchTerms("x ".repeat(30)).length, 8);
  });

  test("sources: only video files, derivatives first, https archive.org/download URLs, authorization attached", async () => {
    const { svc } = archive();
    const sources = await svc.getSources("internet_archive", "night_of_the_living_dead");
    assert.ok(sources.length >= 3);
    assert.ok(sources.every((s) => s.playbackUrl.startsWith("https://archive.org/download/night_of_the_living_dead/")));
    assert.ok(sources.every((s) => !s.playbackUrl.includes("_meta.xml")));
    assert.ok(sources.every((s) => ["public-domain", "open-license"].includes(s.authorization.basis)));
    assert.equal(sources[0].authorization.attribution, "Internet Archive");
    assert.ok(sources.some((s) => s.playbackUrl.endsWith("/sub%20dir/clip.webm")), "path segments are encoded individually");
    assert.equal(sources.at(-1).label.startsWith("h.264"), true, "the large original is last");
  });

  test("access-restricted, unknown-rights, non-movie and unknown items yield nothing (not found / no sources)", async () => {
    const { svc } = archive();
    for (const id of ["lent_book", "not_open", "a_book", "ghost"]) {
      await assert.rejects(() => svc.getDetails("internet_archive", id), { code: "MEDIA_NOT_FOUND" }, id);
      assert.deepEqual(await svc.getSources("internet_archive", id), [], id);
    }
  });

  test("an item with no verifiable basis is refused even if it sits in an unlisted collection", async () => {
    const { svc } = archive({}, { IA_COLLECTIONS: "silent_films" });
    await assert.rejects(() => svc.getDetails("internet_archive", "night_of_the_living_dead"), { code: "MEDIA_NOT_FOUND" });
  });

  test("an upstream outage is reported as MEDIA_UNAVAILABLE without leaking details", async () => {
    const { svc } = archive({ fail: true });
    await assert.rejects(() => svc.search({ query: "x", providers: "internet_archive" }), (e) => e.code === "MEDIA_UNAVAILABLE" && !JSON.stringify(e.extra).includes("net down"));
    const bad = archive({ status: 500 });
    await assert.rejects(() => bad.svc.search({ query: "x" }), { code: "MEDIA_UNAVAILABLE" });
  });

  test("invalid IA_COLLECTIONS makes this provider 'failed' while the registry keeps working", async () => {
    const { svc, registry } = archive({}, { IA_COLLECTIONS: "bad collection!!" });
    const out = await svc.search({ query: "x" }).catch((e) => e);
    assert.equal(out.code, "MEDIA_UNAVAILABLE");
    assert.equal(registry.list().find((p) => p.id === "internet_archive").status, "failed");
  });

  test("the adapter's playback host is published for the direct-playback allowlist", () => {
    assert.ok([...archive().registry.playbackHosts()].includes("archive.org"));
  });
});

describe("user library adapter", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "wp-lib-"));
  const write = (obj, name = "lib.json") => { const f = path.join(tmp, name); fs.writeFileSync(f, typeof obj === "string" ? obj : JSON.stringify(obj)); return f; };
  const mod = (file) => createMediaModule({ env: { MEDIA_LIBRARY_FILE: file, MEDIA_PROVIDERS: "my_library" }, logger: silentLogger });
  const good = { items: [
    { id: "my-film", title: "My Film", description: "Mine", year: 2021, type: "movie", poster: "https://media.example.test/p.jpg", sources: [{ label: "1080p", url: "https://media.example.test/my-film.mp4", basis: "user-owned" }] },
    { id: "show-1", title: "My Show", type: "tv", sources: [] },
  ] };

  test("is unconfigured without MEDIA_LIBRARY_FILE (and says which variable, never a value)", () => {
    const p = createMediaModule({ env: {}, logger: silentLogger }).registry.list().find((x) => x.id === "my_library");
    assert.deepEqual([p.status, p.missingEnv], ["unconfigured", ["MEDIA_LIBRARY_FILE"]]);
  });

  test("search / details / sources work from the catalogue; hosts are exposed for direct playback", async () => {
    const m = mod(write(good));
    const out = await m.service.search({ query: "my" });
    assert.deepEqual(out.results.map((r) => r.id).sort(), ["my_library:my-film", "my_library:show-1"]);
    assert.equal((await m.service.search({ query: "my", type: "tv" })).results.length, 1);
    assert.equal((await m.service.getSources("my_library", "my-film"))[0].authorization.basis, "user-owned");
    assert.deepEqual(await m.service.getSources("my_library", "show-1"), []);
    await m.registry.initialize();
    assert.ok([...m.registry.playbackHosts()].includes("media.example.test"));
  });

  test("an invalid catalogue (bad basis, duplicate ids, bad JSON, missing items) fails this provider only", async () => {
    const cases = {
      basis: { items: [{ id: "a", title: "A", sources: [{ url: "https://x.test/a.mp4", basis: "pirated" }] }] },
      dup: { items: [{ id: "a", title: "A" }, { id: "a", title: "B" }] },
      noitems: {}, json: "{not json", missing: undefined,
    };
    for (const [name, body] of Object.entries(cases)) {
      const m = mod(body === undefined ? path.join(tmp, "nope.json") : write(body, `${name}.json`));
      await m.registry.initialize();
      assert.equal(m.registry.list().find((p) => p.id === "my_library").status, "failed", name);
    }
  });
});
