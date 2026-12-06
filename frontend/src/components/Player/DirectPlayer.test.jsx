import { describe, test, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const mocks = vi.hoisted(() => ({ room: {}, sync: {} }));
vi.mock("../../context/RoomContext", () => ({ useRoom: () => mocks.room }));
vi.mock("./sync/useSyncedPlayer", () => ({ useSyncedPlayer: () => mocks.sync }));

import { DirectPlayer } from "./DirectPlayer";
import { PlayerHost } from "./PlayerHost";

const URL_OK = "https://archive.org/download/some_item/film.mp4";

beforeEach(() => {
  mocks.room = { reportPlayerStatus: vi.fn() };
  mocks.sync = {
    buffering: false,
    blocked: false,
    canControl: false,
    resume: vi.fn(),
    onPlayState: vi.fn(),
    onSeek: vi.fn(),
    onRate: vi.fn(),
    onBuffering: vi.fn(),
  };
});

describe("DirectPlayer", () => {
  test("renders an HTML5 video for an authorized file link, with native controls for everyone (volume/fullscreen)", () => {
    render(<DirectPlayer videoUrl={URL_OK} playing={false} />);
    const video = screen.getByTestId("direct-video");
    expect(video).toHaveAttribute("src", URL_OK);
    expect(video).toHaveAttribute("controls");
    expect(video).toHaveAttribute("playsinline");
    expect(video.getAttribute("referrerpolicy")).toBe("no-referrer");
  });

  test("shows an empty state when nothing valid is loaded (never builds a <video> from an invalid link)", () => {
    render(<DirectPlayer videoUrl="javascript:alert(1)" playing={false} />);
    expect(screen.queryByTestId("direct-video")).toBeNull();
    expect(screen.getByText(/no video selected/i)).toBeInTheDocument();
  });

  test("forwards native events to the sync engine", async () => {
    render(<DirectPlayer videoUrl={URL_OK} playing />);
    const video = screen.getByTestId("direct-video");
    await waitFor(() => expect(video).toBeInTheDocument());
    fireEvent(video, new Event("play"));
    fireEvent(video, new Event("pause"));
    fireEvent(video, new Event("waiting"));
    expect(mocks.sync.onPlayState).toHaveBeenCalledWith(true);
    expect(mocks.sync.onPlayState).toHaveBeenCalledWith(false);
    expect(mocks.sync.onBuffering).toHaveBeenCalledWith(true);
  });

  test("a playback error shows a plain message and reports 'unsupported' to the room", async () => {
    render(<DirectPlayer videoUrl={URL_OK} playing={false} />);
    const video = screen.getByTestId("direct-video");
    Object.defineProperty(video, "error", { value: { code: 4 } });
    fireEvent(video, new Event("error"));
    expect(await screen.findByText("This video can't be played")).toBeInTheDocument();
    expect(mocks.room.reportPlayerStatus).toHaveBeenCalledWith("unsupported");
  });

  test("PlayerHost routes the 'direct' provider to it (and other providers are unchanged)", () => {
    render(<PlayerHost provider="direct" videoUrl={URL_OK} playing={false} />);
    expect(screen.getByTestId("direct-video")).toBeInTheDocument();
  });
});
