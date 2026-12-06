import { describe, test, expect, vi, beforeEach } from "vitest";

const get = vi.hoisted(() => vi.fn());
vi.mock("./api", () => ({ api: { get }, default: { get } }));
import mediaService from "./mediaService";

beforeEach(() => get.mockReset());

describe("mediaService", () => {
  test("search sends only meaningful params (no type 'all', no page 1)", async () => {
    get.mockResolvedValue({ data: { results: [] } });
    await mediaService.search({ query: "metropolis", type: "all", page: 1 });
    expect(get).toHaveBeenCalledWith("/media/search", {
      params: { q: "metropolis" },
      signal: undefined,
    });
    await mediaService.search(
      { query: "x", type: "tv", page: 3, providers: ["a", "b"] },
      { signal: "S" },
    );
    expect(get).toHaveBeenLastCalledWith("/media/search", {
      params: { q: "x", type: "tv", page: 3, providers: "a,b" },
      signal: "S",
    });
  });
  test("details/sources URL-encode their path segments", async () => {
    get.mockResolvedValue({ data: { item: { id: 1 }, sources: [1] } });
    expect(await mediaService.details("p", "a b/../c")).toEqual({ id: 1 });
    expect(get.mock.calls[0][0]).toBe("/media/p/a%20b%2F..%2Fc");
    expect(await mediaService.sources("p", "m1")).toEqual([1]);
    expect(get.mock.calls[1][0]).toBe("/media/p/m1/sources");
  });
  test("providers unwraps the list", async () => {
    get.mockResolvedValue({ data: { providers: [{ id: "x" }] } });
    expect(await mediaService.providers()).toEqual([{ id: "x" }]);
  });
});
