// Movies section: every state (idle / loading / results / empty / error / partial), details + authorized sources,
// and who may share. The media API is a fake service: no network.
import { describe, test, expect, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MediaSection } from "./MediaSection";

const item = (n, over = {}) => ({
  id: `p:${n}`,
  providerId: "p",
  mediaId: String(n),
  title: `Film ${n}`,
  description: `About film ${n}`,
  posterUrl: `https://img.example.test/${n}.jpg`,
  releaseYear: 1920 + n,
  mediaType: "movie",
  ...over,
});
const SOURCE = {
  id: "s1",
  label: "MPEG4 (120 MB)",
  playbackUrl: "https://archive.org/download/x/film.mp4",
  authorization: {
    basis: "public-domain",
    license: "Public domain / CC0",
    attribution: "Internet Archive",
    licenseUrl: "https://creativecommons.org/publicdomain/mark/1.0/",
  },
};

function fakeService(over = {}) {
  return {
    search: vi.fn(async () => ({
      results: [item(1), item(2, { mediaType: "tv", posterUrl: null })],
      providers: [{ id: "p", ok: true }],
      partial: false,
    })),
    details: vi.fn(async (_p, id) => item(id, { description: `Full details ${id}` })),
    sources: vi.fn(async () => [SOURCE]),
    ...over,
  };
}
const searchFor = async (text = "film") => {
  const user = userEvent.setup();
  await user.type(screen.getByRole("searchbox", { name: /search movies/i }), text);
  await user.click(screen.getByRole("button", { name: /^search$/i }));
  return user;
};

describe("search states", () => {
  test("idle: invites a search and can't submit an empty query", () => {
    render(<MediaSection service={fakeService()} />);
    expect(screen.getByText(/find something to watch/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^search$/i })).toBeDisabled();
  });

  test("results show poster, title, year, type and description; the query/type reach the service", async () => {
    const service = fakeService();
    render(<MediaSection service={service} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("radio", { name: "TV" }));
    await user.type(screen.getByRole("searchbox"), "  film ");
    await user.click(screen.getByRole("button", { name: /^search$/i }));
    const list = await screen.findByRole("list", { name: /search results/i });
    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(within(list).getByText("Film 1")).toBeInTheDocument();
    expect(within(list).getByText("1921")).toBeInTheDocument();
    expect(within(list).getByText("About film 1")).toBeInTheDocument();
    expect(list.querySelector("img").getAttribute("src")).toBe("https://img.example.test/1.jpg");
    expect(service.search).toHaveBeenCalledWith(
      { query: "film", type: "tv", page: 1 },
      expect.anything(),
    );
  });

  test("a title with no poster still renders (icon fallback) and a missing year says so", async () => {
    const service = fakeService({
      search: vi.fn(async () => ({
        results: [item(3, { posterUrl: null, releaseYear: null })],
        providers: [],
      })),
    });
    render(<MediaSection service={service} />);
    await searchFor();
    expect(await screen.findByText("Year unknown")).toBeInTheDocument();
  });

  test("loading: shown while the request is pending", async () => {
    let release;
    const service = fakeService({ search: vi.fn(() => new Promise((r) => (release = r))) });
    render(<MediaSection service={service} />);
    await searchFor();
    expect(await screen.findByRole("status")).toHaveTextContent(/searching/i);
    release({ results: [], providers: [] });
    await screen.findByText(/no results/i);
  });

  test("empty: explains and doesn't show an error", async () => {
    const service = fakeService({ search: vi.fn(async () => ({ results: [], providers: [] })) });
    render(<MediaSection service={service} />);
    await searchFor("zzz");
    expect(await screen.findByText(/no results for “zzz”/i)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("error: a plain message with Try again, which retries the same search", async () => {
    const search = vi
      .fn()
      .mockRejectedValueOnce(
        Object.assign(new Error("Movie search is unavailable right now."), {
          code: "MEDIA_UNAVAILABLE",
        }),
      )
      .mockResolvedValue({ results: [item(1)], providers: [] });
    render(<MediaSection service={fakeService({ search })} />);
    const user = await searchFor();
    expect(await screen.findByRole("alert")).toHaveTextContent(/unavailable right now/i);
    await user.click(screen.getByRole("button", { name: /try again/i }));
    expect(await screen.findByText("Film 1")).toBeInTheDocument();
    expect(search).toHaveBeenCalledTimes(2);
    expect(search.mock.calls[1][0].query).toBe("film");
  });

  test("rate limiting gets friendly wording", async () => {
    const search = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error("x"), { code: "RATE_LIMITED" }));
    render(<MediaSection service={fakeService({ search })} />);
    await searchFor();
    expect(await screen.findByRole("alert")).toHaveTextContent(/too fast/i);
  });

  test("partial: results still show, with a notice that some sources didn't respond", async () => {
    const service = fakeService({
      search: vi.fn(async () => ({
        results: [item(1)],
        providers: [
          { id: "a", ok: true },
          { id: "b", ok: false },
        ],
        partial: true,
      })),
    });
    render(<MediaSection service={service} />);
    await searchFor();
    expect(await screen.findByText("Film 1")).toBeInTheDocument();
    expect(screen.getByText(/some sources didn't respond/i)).toBeInTheDocument();
  });

  test("Load more appends the next page", async () => {
    const search = vi
      .fn()
      .mockResolvedValueOnce({
        results: [item(1)],
        providers: [{ id: "p", ok: true, hasMore: true }],
      })
      .mockResolvedValueOnce({
        results: [item(2)],
        providers: [{ id: "p", ok: true, hasMore: false }],
      });
    render(<MediaSection service={fakeService({ search })} />);
    const user = await searchFor();
    await user.click(await screen.findByRole("button", { name: /load more/i }));
    expect(await screen.findByText("Film 2")).toBeInTheDocument();
    expect(screen.getByText("Film 1")).toBeInTheDocument();
    expect(search.mock.calls[1][0].page).toBe(2);
    expect(screen.queryByRole("button", { name: /load more/i })).toBeNull();
  });

  test("a slow older search can't overwrite a newer one", async () => {
    let releaseOld;
    const search = vi
      .fn()
      .mockImplementationOnce(
        (_q, { signal }) =>
          new Promise((resolve, reject) => {
            releaseOld = () => resolve({ results: [item(9, { title: "OLD" })], providers: [] });
            signal.addEventListener("abort", () =>
              reject(Object.assign(new Error("aborted"), { name: "CanceledError" })),
            );
          }),
      )
      .mockResolvedValueOnce({ results: [item(1, { title: "NEW" })], providers: [] });
    render(<MediaSection service={fakeService({ search })} />);
    const user = userEvent.setup();
    const box = screen.getByRole("searchbox");
    await user.type(box, "a");
    await user.click(screen.getByRole("button", { name: /^search$/i }));
    await user.clear(box);
    await user.type(box, "b");
    await user.click(screen.getByRole("button", { name: /^search$/i }));
    await screen.findByText("NEW");
    releaseOld?.();
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByText("OLD")).toBeNull();
  });
});

describe("details and sharing", () => {
  async function openFirst(props = {}) {
    const service = fakeService();
    const onShare = vi.fn(() => true);
    render(<MediaSection service={service} canShare onShare={onShare} {...props} />);
    const user = await searchFor();
    await user.click(await screen.findByRole("button", { name: /film 1 \(1921\)/i }));
    return { user, service, onShare };
  }

  test("opening a title loads its details and lists AUTHORIZED sources with their license basis", async () => {
    const { service } = await openFirst();
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText("Full details 1")).toBeInTheDocument();
    expect(service.details).toHaveBeenCalledWith("p", "1", expect.anything());
    expect(service.sources).toHaveBeenCalledWith("p", "1", expect.anything());
    const sources = within(dialog).getByRole("list", { name: "Sources" });
    expect(sources).toHaveTextContent("MPEG4 (120 MB)");
    expect(sources).toHaveTextContent(/public domain/i);
    expect(sources).toHaveTextContent("Internet Archive");
    const link = within(sources).getByRole("link", { name: /license/i });
    expect(link).toHaveAttribute("rel", expect.stringContaining("noopener"));
  });

  test("host/moderator: 'Share with room' hands the source and title to the room, then closes", async () => {
    const { user, onShare } = await openFirst();
    await user.click(await screen.findByRole("button", { name: /share mpeg4 .* with the room/i }));
    expect(onShare).toHaveBeenCalledTimes(1);
    expect(onShare.mock.calls[0][0].playbackUrl).toBe(SOURCE.playbackUrl);
    expect(onShare.mock.calls[0][1].title).toBe("Film 1");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  test("a participant can read details but the share button is disabled, with the reason", async () => {
    const { onShare } = await openFirst({ canShare: false });
    const btn = await screen.findByRole("button", { name: /share mpeg4 .* with the room/i });
    expect(btn).toBeDisabled();
    expect(screen.getByText(/only the host and moderators can change/i)).toBeInTheDocument();
    expect(onShare).not.toHaveBeenCalled();
  });

  test("no authorized source: says so and offers nothing to share", async () => {
    const service = fakeService({ sources: vi.fn(async () => []) });
    render(<MediaSection service={service} canShare onShare={vi.fn()} />);
    const user = await searchFor();
    await user.click(await screen.findByRole("button", { name: /film 1/i }));
    expect(await screen.findByText(/no authorized source/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /share/i })).toBeNull();
  });

  test("a details failure shows an error inside the dialog, which can still be closed", async () => {
    const service = fakeService({
      details: vi.fn(async () => {
        throw new Error("That title isn't available.");
      }),
    });
    render(<MediaSection service={service} canShare onShare={vi.fn()} />);
    const user = await searchFor();
    await user.click(await screen.findByRole("button", { name: /film 1/i }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(/isn't available/i);
    await user.click(within(dialog).getByRole("button", { name: /close dialog/i }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
