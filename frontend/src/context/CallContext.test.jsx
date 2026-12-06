// CallContext + call UI against a FAKE socket and a FAKE media session (no WebRTC, no LiveKit).
import { describe, test, expect, vi, beforeEach } from "vitest";
import { render, screen, act, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mocks = vi.hoisted(() => ({
  room: { userId: "me", role: "participant", connectionStatus: "connected" },
  handlers: new Map(),
  emit: vi.fn(),
  toast: { info: vi.fn(), warning: vi.fn(), error: vi.fn(), success: vi.fn() },
}));
vi.mock("../services/socketService", () => {
  const svc = {
    emit: mocks.emit,
    on: (event, fn) => {
      const set = mocks.handlers.get(event) || new Set();
      set.add(fn);
      mocks.handlers.set(event, set);
      return () => set.delete(fn);
    },
  };
  return { socketService: svc, default: svc };
});
vi.mock("./RoomContext", () => ({ useRoom: () => mocks.room }));
vi.mock("sonner", () => ({ toast: mocks.toast }));

import { CallProvider } from "./CallContext";
import { CallPanel } from "../components/Call/CallPanel";
import { CallPeoplePanel } from "../components/Call/CallPeoplePanel";

const fire = (event, payload) =>
  act(async () => {
    for (const fn of [...(mocks.handlers.get(event) || [])]) fn(payload);
  });
const emitted = (event) => mocks.emit.mock.calls.filter(([e]) => e === event);

const person = (id, over = {}) => ({
  id,
  username: id === "me" ? "Me" : id,
  role: "participant",
  kind: "user",
  online: true,
  inCall: false,
  connected: false,
  mic: false,
  camera: false,
  serverMuted: false,
  blocked: false,
  ...over,
});
const callState = (participants, over = {}) => ({
  enabled: true,
  muteAll: false,
  participants,
  ...over,
});

/** A fake media session. Like LiveKit, its tiles change when devices are enabled. */
function makeSessionFactory() {
  const sessions = [];
  const factory = vi.fn(async (creds, cb) => {
    const tile = {
      identity: "me",
      name: "Me",
      isLocal: true,
      micOn: false,
      cameraOn: false,
      speaking: false,
      videoTrack: null,
    };
    const s = {
      creds,
      cb,
      tile,
      failWith: null,
      setMicrophone: vi.fn(async (on) => {
        if (s.failWith) throw s.failWith;
        tile.micOn = on;
        cb.onParticipants([{ ...tile }]);
      }),
      setCamera: vi.fn(async (on) => {
        if (s.failWith) throw s.failWith;
        tile.cameraOn = on;
        cb.onParticipants([{ ...tile }]);
      }),
      disconnect: vi.fn(async () => {}),
    };
    cb.onParticipants([{ ...tile }]);
    sessions.push(s);
    return s;
  });
  factory.sessions = sessions;
  return factory;
}

function Harness({ factory }) {
  return (
    <CallProvider createSession={factory}>
      <CallPanel />
      <CallPeoplePanel currentUserId="me" role={mocks.room.role} />
    </CallProvider>
  );
}

async function renderCall({ role = "participant", state, factory = makeSessionFactory() } = {}) {
  mocks.room = { userId: "me", role, connectionStatus: "connected" };
  const view = render(<Harness factory={factory} />);
  await fire("call_state", state || callState([person("me"), person("Ann")]));
  return { factory, view, user: userEvent.setup() };
}
const joinAndConnect = async (ctx) => {
  await ctx.user.click(screen.getByRole("button", { name: /^join call$/i }));
  await fire("call_credentials", { url: "wss://sfu.example.test", token: "t1", micAllowed: true });
  await screen.findByRole("toolbar", { name: /call controls/i });
};

beforeEach(() => {
  mocks.handlers.clear();
  mocks.emit.mockClear();
  Object.values(mocks.toast).forEach((f) => f.mockClear());
});

describe("availability and joining", () => {
  test("when calls aren't enabled on the server the call area stays out of the way", async () => {
    await renderCall({ state: callState([person("me")], { enabled: false }) });
    expect(screen.queryByRole("button", { name: /^join call$/i })).toBeNull();
    expect(screen.getByText(/calls aren't enabled/i)).toBeInTheDocument(); // the Call tab explains
  });

  test("asks the server for the call state when the room connects", async () => {
    await renderCall();
    expect(emitted("call_get_state").length).toBeGreaterThan(0);
  });

  test("nothing starts on its own; 'Join call' is explicit and says devices stay off", async () => {
    const { factory } = await renderCall();
    expect(screen.getByText(/camera and microphone stay off/i)).toBeInTheDocument();
    expect(emitted("call_join")).toHaveLength(0);
    expect(factory).not.toHaveBeenCalled();
  });

  test("joining connects with the server's credentials but turns NO device on (no auto camera/mic)", async () => {
    const ctx = await renderCall();
    await ctx.user.click(screen.getByRole("button", { name: /^join call$/i }));
    expect(emitted("call_join")).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveTextContent(/joining/i);
    await fire("call_credentials", {
      url: "wss://sfu.example.test",
      token: "t1",
      micAllowed: true,
    });
    await screen.findByRole("toolbar", { name: /call controls/i });
    const s = ctx.factory.sessions[0];
    expect(s.creds).toMatchObject({ url: "wss://sfu.example.test", token: "t1" });
    expect(s.setMicrophone).not.toHaveBeenCalled();
    expect(s.setCamera).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /turn on microphone/i })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByRole("button", { name: /turn on camera/i })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await waitFor(() =>
      expect(emitted("call_media_state").at(-1)[1]).toEqual({ mic: false, camera: false }),
    );
  });

  test("a server refusal while joining (full / blocked / unavailable) shows the reason and returns to the banner", async () => {
    const ctx = await renderCall();
    await ctx.user.click(screen.getByRole("button", { name: /^join call$/i }));
    await fire("error_event", { code: "CALL_FULL", message: "The call is full (12 people)." });
    expect(await screen.findByRole("alert")).toHaveTextContent(/call is full/i);
    expect(screen.getByRole("button", { name: /^join call$/i })).toBeInTheDocument();
  });

  test("if the media connection fails, the user sees an error and can retry", async () => {
    const factory = vi.fn(async () => {
      throw new Error("ws failed");
    });
    const ctx = await renderCall({ factory });
    await ctx.user.click(screen.getByRole("button", { name: /^join call$/i }));
    await fire("call_credentials", { url: "wss://x", token: "t" });
    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't connect to the call/i);
    expect(screen.getByRole("button", { name: /^join call$/i })).toBeInTheDocument();
  });

  test("a person who was removed from the call can't press Join", async () => {
    await renderCall({ state: callState([person("me", { blocked: true })]) });
    expect(screen.getByRole("button", { name: /^join call$/i })).toBeDisabled();
    expect(
      screen.getByText(/removed from the call/i, { selector: "p[role=status]" }),
    ).toBeInTheDocument();
  });
});

describe("microphone and camera permissions", () => {
  test("turning the microphone on is explicit; the tile and the server hint reflect it", async () => {
    const ctx = await renderCall();
    await joinAndConnect(ctx);
    await ctx.user.click(screen.getByRole("button", { name: /turn on microphone/i }));
    expect(ctx.factory.sessions[0].setMicrophone).toHaveBeenCalledWith(true);
    expect(await screen.findByRole("button", { name: /turn off microphone/i })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await waitFor(() =>
      expect(emitted("call_media_state").at(-1)[1]).toEqual({ mic: true, camera: false }),
    );
    await ctx.user.click(screen.getByRole("button", { name: /turn off microphone/i }));
    expect(ctx.factory.sessions[0].setMicrophone).toHaveBeenLastCalledWith(false);
  });

  test("browser permission DENIED: a clear, dismissible message; the device stays off; the call continues", async () => {
    const ctx = await renderCall();
    await joinAndConnect(ctx);
    ctx.factory.sessions[0].failWith = Object.assign(new Error("denied"), {
      name: "NotAllowedError",
    });
    await ctx.user.click(screen.getByRole("button", { name: /turn on camera/i }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/camera was blocked/i);
    expect(screen.getByRole("button", { name: /turn on camera/i })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByRole("toolbar")).toBeInTheDocument();
    await ctx.user.click(within(alert).getByRole("button", { name: /dismiss camera message/i }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("no device found / device busy get their own messages", async () => {
    const ctx = await renderCall();
    await joinAndConnect(ctx);
    const s = ctx.factory.sessions[0];
    s.failWith = Object.assign(new Error("x"), { name: "NotFoundError" });
    await ctx.user.click(screen.getByRole("button", { name: /turn on microphone/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/no microphone was found/i);
    s.failWith = Object.assign(new Error("x"), { name: "NotReadableError" });
    await ctx.user.click(screen.getByRole("button", { name: /turn on microphone/i }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/in use/i));
  });

  test("a device that disappears mid-call (unplugged) shows a message and reads as off", async () => {
    const ctx = await renderCall();
    await joinAndConnect(ctx);
    await ctx.user.click(screen.getByRole("button", { name: /turn on microphone/i }));
    const s = ctx.factory.sessions[0];
    await act(async () => {
      s.tile.micOn = false; // the track ended
      s.cb.onParticipants([{ ...s.tile }]);
      s.cb.onDeviceError({
        kind: "mic",
        error: Object.assign(new Error("gone"), { name: "NotFoundError" }),
      });
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(/no microphone was found/i);
    expect(screen.getByRole("button", { name: /turn on microphone/i })).toBeInTheDocument();
  });

  test("when the server has muted you the mic button is locked (no attempt is made), but the camera still works", async () => {
    const ctx = await renderCall({
      state: callState([person("me", { serverMuted: true }), person("Ann")], { muteAll: true }),
    });
    await joinAndConnect(ctx);
    const mic = screen.getByRole("button", { name: /turn on microphone/i });
    expect(mic).toBeDisabled();
    expect(mic).toHaveAttribute("title", expect.stringMatching(/muted by the host/i));
    expect(screen.getByText(/host has muted everyone/i)).toBeInTheDocument();
    await ctx.user.click(screen.getByRole("button", { name: /turn on camera/i }));
    expect(ctx.factory.sessions[0].setCamera).toHaveBeenCalledWith(true);
    expect(ctx.factory.sessions[0].setMicrophone).not.toHaveBeenCalled();
  });
});

describe("moderation events reaching a participant", () => {
  test("a forced mute silences the live microphone and tells the user", async () => {
    const ctx = await renderCall();
    await joinAndConnect(ctx);
    await ctx.user.click(screen.getByRole("button", { name: /turn on microphone/i }));
    await fire(
      "call_state",
      callState([
        person("me", { inCall: true, connected: true, serverMuted: true }),
        person("Ann"),
      ]),
    );
    await fire("call_forced_mute", { allowed: false });
    expect(ctx.factory.sessions[0].setMicrophone).toHaveBeenLastCalledWith(false);
    expect(mocks.toast.info).toHaveBeenCalledWith(expect.stringMatching(/muted your microphone/i));
    expect(await screen.findByRole("button", { name: /turn on microphone/i })).toBeDisabled();
  });

  test("unmute only lifts the restriction: the microphone does NOT switch itself back on", async () => {
    const ctx = await renderCall({ state: callState([person("me", { serverMuted: true })]) });
    await joinAndConnect(ctx);
    await fire("call_state", callState([person("me", { inCall: true, connected: true })]));
    await fire("call_forced_mute", { allowed: true });
    expect(ctx.factory.sessions[0].setMicrophone).not.toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: /turn on microphone/i })).toBeEnabled();
  });

  test("being removed ends the session locally, disconnects media, and explains", async () => {
    const ctx = await renderCall();
    await joinAndConnect(ctx);
    await fire("call_ended", { reason: "removed" });
    expect(ctx.factory.sessions[0].disconnect).toHaveBeenCalled();
    expect(mocks.toast.warning).toHaveBeenCalledWith(
      expect.stringMatching(/removed from the call/i),
    );
    expect(await screen.findByRole("button", { name: /^join call$/i })).toBeInTheDocument();
  });
});

describe("leaving, disconnects and reconnects", () => {
  test("Leave tells the server, disconnects media and returns to the banner", async () => {
    const ctx = await renderCall();
    await joinAndConnect(ctx);
    await ctx.user.click(screen.getByRole("button", { name: /leave call/i }));
    expect(emitted("call_leave")).toHaveLength(1);
    expect(ctx.factory.sessions[0].disconnect).toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: /^join call$/i })).toBeInTheDocument();
  });

  test("after the socket drops and the room is re-entered, a user who was in the call asks for fresh credentials", async () => {
    const ctx = await renderCall();
    await joinAndConnect(ctx);
    mocks.emit.mockClear();
    await fire("room_state", {});
    expect(emitted("call_get_state")).toHaveLength(1);
    expect(emitted("call_join")).toHaveLength(1);
    await fire("call_credentials", { url: "wss://sfu.example.test", token: "t2" });
    await waitFor(() => expect(ctx.factory.sessions).toHaveLength(2));
    expect(ctx.factory.sessions[0].disconnect).toHaveBeenCalled(); // the stale session is replaced, not duplicated
    // devices are off again after a reconnect
    expect(screen.getByRole("button", { name: /turn on microphone/i })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  test("someone who wasn't in the call does NOT auto-join when the room reconnects", async () => {
    await renderCall();
    mocks.emit.mockClear();
    await fire("room_state", {});
    expect(emitted("call_join")).toHaveLength(0);
  });

  test("the media connection dropping for good triggers a rejoin request; a transient drop shows 'reconnecting'", async () => {
    const ctx = await renderCall();
    await joinAndConnect(ctx);
    const s = ctx.factory.sessions[0];
    await act(async () => s.cb.onConnectionState("reconnecting"));
    expect(screen.getByText(/reconnecting to the call/i)).toBeInTheDocument();
    await act(async () => s.cb.onConnectionState("connected"));
    expect(screen.queryByText(/reconnecting to the call/i)).toBeNull();
    mocks.emit.mockClear();
    await act(async () => s.cb.onConnectionState("disconnected"));
    expect(emitted("call_join")).toHaveLength(1);
  });

  test("leaving the page (unmount) disconnects the media session", async () => {
    const ctx = await renderCall();
    await joinAndConnect(ctx);
    ctx.view.unmount();
    expect(ctx.factory.sessions[0].disconnect).toHaveBeenCalled();
  });

  test("credentials that arrive after the user already left are ignored (no ghost session)", async () => {
    const ctx = await renderCall();
    await ctx.user.click(screen.getByRole("button", { name: /^join call$/i }));
    await ctx.user.click(await screen.findByRole("status").then(() => document.body)); // no-op click, keeps the test honest
    await fire("call_ended", { reason: "left" });
    await fire("call_credentials", { url: "wss://x", token: "late" });
    expect(ctx.factory).not.toHaveBeenCalled();
  });
});

describe("participants panel + moderation controls", () => {
  const roster = (extra = {}) =>
    callState([
      person("me", { inCall: true, connected: true, mic: true, camera: false, ...extra }),
      person("Hosty", { role: "host", inCall: true, connected: true }),
      person("Mody", { role: "moderator", inCall: true, connected: true }),
      person("Ann", { inCall: true, connected: true, mic: true, camera: true }),
      person("Bob", { serverMuted: true, inCall: true, connected: true }),
      person("Cy", { blocked: true }),
    ]);

  test("EVERYONE sees each person's call status and mic/camera state, with no moderation buttons for a plain participant", async () => {
    await renderCall({ role: "participant", state: roster() });
    const list = screen.getByRole("list", { name: /call status/i });
    expect(within(list).getAllByRole("listitem")).toHaveLength(6);
    expect(within(list).getAllByText(/microphone on/i).length).toBeGreaterThan(0);
    expect(within(list).getByText(/removed from call/i)).toBeInTheDocument();
    expect(within(list).getByText(/muted by host/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /mute all/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /^mute /i })).toBeNull();
    expect(screen.queryByRole("button", { name: /remove .* from the call/i })).toBeNull();
  });

  test("HOST sees mute-all / unmute-all and per-person controls for everyone but themselves", async () => {
    mocks.room = { userId: "me", role: "host", connectionStatus: "connected" };
    const ctx = await renderCall({ role: "host", state: roster({ role: "host" }) });
    await ctx.user.click(screen.getByRole("button", { name: "Mute all participants" }));
    expect(emitted("call_mute_all")).toHaveLength(1);
    await ctx.user.click(screen.getByRole("button", { name: "Unmute all participants" }));
    expect(emitted("call_unmute_all")).toHaveLength(1);
    await ctx.user.click(screen.getByRole("button", { name: "Mute Ann" }));
    expect(emitted("call_mute").at(-1)[1]).toEqual({ userId: "Ann" });
    await ctx.user.click(screen.getByRole("button", { name: "Unmute Bob" }));
    expect(emitted("call_unmute").at(-1)[1]).toEqual({ userId: "Bob" });
    await ctx.user.click(screen.getByRole("button", { name: /remove ann from the call/i }));
    expect(emitted("call_remove").at(-1)[1]).toEqual({ userId: "Ann" });
    await ctx.user.click(screen.getByRole("button", { name: /allow cy back/i }));
    expect(emitted("call_allow").at(-1)[1]).toEqual({ userId: "Cy" });
    expect(screen.getByRole("button", { name: "Mute Mody" })).toBeInTheDocument(); // the host may moderate moderators
    expect(screen.queryByRole("button", { name: "Mute Me" })).toBeNull();
  });

  test("a MODERATOR has the same A/V controls, but only on regular participants (never the host or another moderator)", async () => {
    const ctx = await renderCall({ role: "moderator", state: roster({ role: "moderator" }) });
    await ctx.user.click(screen.getByRole("button", { name: "Mute all participants" }));
    expect(emitted("call_mute_all")).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Mute Ann" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mute Hosty" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Mute Mody" })).toBeNull();
    expect(screen.queryByRole("button", { name: /remove hosty from the call/i })).toBeNull();
  });

  test("hiding a button is cosmetic: the client never sends role information with a moderation event", async () => {
    mocks.room = { userId: "me", role: "host", connectionStatus: "connected" };
    const ctx = await renderCall({ role: "host", state: roster({ role: "host" }) });
    await ctx.user.click(screen.getByRole("button", { name: "Mute Ann" }));
    for (const [, payload] of mocks.emit.mock.calls.filter(([e]) => e.startsWith("call_mute"))) {
      expect(JSON.stringify(payload ?? {})).not.toMatch(/role|isHost|host/i);
    }
  });
});

describe("video tiles", () => {
  test("avatar when the camera is off, a <video> when on; speaking is highlighted; you are first", async () => {
    const ctx = await renderCall();
    await joinAndConnect(ctx);
    const s = ctx.factory.sessions[0];
    const attach = vi.fn(),
      detach = vi.fn();
    await act(async () =>
      s.cb.onParticipants([
        {
          identity: "ann",
          name: "Ann",
          isLocal: false,
          micOn: true,
          cameraOn: true,
          speaking: true,
          videoTrack: { attach, detach },
        },
        {
          identity: "me",
          name: "Me",
          isLocal: true,
          micOn: false,
          cameraOn: false,
          speaking: false,
          videoTrack: null,
        },
        {
          identity: "bob",
          name: "Bob",
          isLocal: false,
          micOn: false,
          cameraOn: false,
          speaking: false,
          videoTrack: null,
        },
      ]),
    );
    const grid = screen.getByRole("list", { name: /call participants/i });
    const tiles = within(grid).getAllByRole("listitem");
    expect(tiles).toHaveLength(3);
    expect(tiles[0]).toHaveAccessibleName(/me \(you\), microphone off, camera off/i); // you first
    expect(tiles[1]).toHaveAttribute("data-speaking", "true"); // then the active speaker
    expect(within(tiles[1]).getByTestId("tile-video")).toBeInTheDocument();
    expect(attach).toHaveBeenCalledTimes(1);
    expect(within(tiles[0]).getByTestId("tile-avatar")).toBeInTheDocument();
    expect(within(tiles[2]).getByTestId("tile-avatar")).toBeInTheDocument();
    await act(async () =>
      s.cb.onParticipants([
        {
          identity: "me",
          name: "Me",
          isLocal: true,
          micOn: false,
          cameraOn: false,
          speaking: false,
          videoTrack: null,
        },
      ]),
    );
    expect(detach).toHaveBeenCalled(); // the track is detached when it goes away
  });

  test("the player area is never covered: the call renders as an ordinary block that can be collapsed", async () => {
    const ctx = await renderCall();
    await joinAndConnect(ctx);
    const section = screen.getByRole("region", { name: /voice and video call/i });
    expect(section.className).not.toMatch(/\b(fixed|absolute)\b/);
    await ctx.user.click(screen.getByRole("button", { name: /hide video/i }));
    expect(screen.queryByRole("list", { name: /call participants/i })).toBeNull();
    expect(screen.getByRole("toolbar", { name: /call controls/i })).toBeInTheDocument(); // controls remain
  });
});
