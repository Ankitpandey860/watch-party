import { describe, test, expect, vi } from "vitest";
import { assertAdapter } from "./contract";
import { createHtml5Adapter, describeHtml5Error } from "./html5";

function fakeVideo() {
  const el = new EventTarget();
  Object.assign(el, {
    currentTime: 0,
    duration: NaN,
    playbackRate: 1,
    volume: 1,
    play: vi.fn(() => Promise.resolve()),
    pause: vi.fn(),
    error: null,
  });
  return el;
}

describe("HTML5 adapter", () => {
  test("satisfies the PlayerAdapter contract with every capability the element really has", () => {
    const a = createHtml5Adapter(fakeVideo());
    expect(() => assertAdapter(a)).not.toThrow();
    expect(a.caps).toEqual({ play: true, pause: true, seek: true, rate: true, volume: true });
  });

  test("commands map onto the element; unknown duration reads as 0; volume is clamped to 0..1", () => {
    const v = fakeVideo();
    const a = createHtml5Adapter(v);
    a.play();
    a.pause();
    a.seekTo(42);
    a.setRate(1.5);
    a.setVolume(250);
    expect(v.play).toHaveBeenCalled();
    expect(v.pause).toHaveBeenCalled();
    expect([a.getCurrentTime(), a.getRate(), v.volume]).toEqual([42, 1.5, 1]);
    expect(a.getDuration()).toBe(0);
    v.duration = 90;
    expect(a.getDuration()).toBe(90);
    a.setVolume(-5);
    expect(v.volume).toBe(0);
  });

  test("a browser autoplay block surfaces as a rejected play() (the sync engine shows 'Join playback')", async () => {
    const v = fakeVideo();
    v.play = () =>
      Promise.reject(Object.assign(new Error("play() failed"), { name: "NotAllowedError" }));
    await expect(createHtml5Adapter(v).play()).rejects.toThrow();
  });

  test("native events are normalised for the sync engine", () => {
    const v = fakeVideo();
    const emit = vi.fn();
    createHtml5Adapter(v, emit);
    v.currentTime = 12;
    for (const name of [
      "play",
      "pause",
      "seeked",
      "ratechange",
      "waiting",
      "playing",
      "canplay",
      "error",
    ])
      v.dispatchEvent(new Event(name));
    expect(emit.mock.calls.map(([e]) => e.type)).toEqual([
      "play",
      "pause",
      "seek",
      "rate",
      "buffering",
      "buffering",
      "buffering",
      "error",
    ]);
    expect(emit.mock.calls[2][0].time).toBe(12);
    expect(emit.mock.calls[4][0].value).toBe(true);
    expect(emit.mock.calls[5][0].value).toBe(false);
  });

  test("destroy removes every listener and pauses; it is idempotent", () => {
    const v = fakeVideo();
    const emit = vi.fn();
    const a = createHtml5Adapter(v, emit);
    a.destroy();
    a.destroy();
    v.dispatchEvent(new Event("play"));
    expect(emit).not.toHaveBeenCalled();
    expect(v.pause).toHaveBeenCalledTimes(1);
  });

  test("media errors become plain-language messages without internals", () => {
    for (const code of [2, 3, 4, undefined]) {
      const d = describeHtml5Error({ code, message: "SECRET internal detail" });
      expect(d.message).not.toMatch(/SECRET/);
      expect(d.message.length).toBeGreaterThan(10);
    }
    expect(describeHtml5Error({ code: 4 }).code).toBe("unsupported");
  });
});
