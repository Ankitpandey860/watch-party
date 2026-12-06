// "direct" playback provider: strict parsing + host allowlist. Pure functions.
import { test, describe, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { directProvider, analyseDirect, setDirectMediaHosts, getDirectMediaHosts } from "../src/providers/direct.js";
import { providerRegistry } from "../src/providers/registry.js";

beforeEach(() => setDirectMediaHosts(["archive.org", "media.example.test"]));

describe("direct provider", () => {
  test("accepts https video files on allowed hosts and subdomains", () => {
    for (const u of ["https://archive.org/download/x/film.mp4", "https://ia800000.us.archive.org/1/items/x/film.webm", "https://media.example.test/a/b.OGV", "https://media.example.test/a.m4v"]) {
      assert.equal(directProvider.parse(u).mediaId, new URL(u).href, u);
    }
  });
  test("rejects everything unsafe, with a human reason", () => {
    const bad = {
      "http://archive.org/a.mp4": /https/, "https://u:p@archive.org/a.mp4": /username/, "https://archive.org:8443/a.mp4": /port/,
      "https://archive.org/a.mp4?token=1": /query/, "https://archive.org/a.mp4#t=5": /query/, "https://archive.org/a.txt": /video file/,
      "https://archive.org/a/../b.mp4": /not allowed|valid/, "https://archive.org//a.mp4": /not allowed/, "https://evilarchive.org/a.mp4": /authorized media source/,
      "https://archive.org.evil.test/a.mp4": /authorized media source/, "javascript:alert(1)": /https|valid/, "not a url": /valid/,
    };
    for (const [u, re] of Object.entries(bad)) {
      assert.equal(directProvider.parse(u), null, u);
      assert.match(directProvider.explain(u), re, u);
    }
    assert.equal(directProvider.parse("x".repeat(600)), null);
    assert.equal(directProvider.parse(42), null);
  });
  test("with an empty allowlist nothing is accepted", () => {
    setDirectMediaHosts([]);
    assert.equal(analyseDirect("https://archive.org/a.mp4").reason.includes("authorized"), true);
    assert.deepEqual(getDirectMediaHosts(), []);
  });
  test("it is registered with the playback registry and does not disturb the existing providers", () => {
    assert.equal(providerRegistry.resolveMedia("https://archive.org/download/x/film.mp4").provider, "direct");
    assert.equal(providerRegistry.resolveMedia("dQw4w9WgXcQ").provider, "youtube");
    assert.equal(providerRegistry.resolveMedia("https://vimeo.com/76979871").provider, "vimeo");
  });
});
