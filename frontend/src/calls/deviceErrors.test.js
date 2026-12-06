import { describe, test, expect } from "vitest";
import { describeDeviceError } from "./deviceErrors";

describe("describeDeviceError", () => {
  test.each([
    ["NotAllowedError", "mic", "denied", /blocked.*microphone|microphone.*blocked/i],
    ["PermissionDeniedError", "camera", "denied", /camera/i],
    ["NotFoundError", "mic", "not-found", /no microphone was found/i],
    ["DevicesNotFoundError", "camera", "not-found", /no camera was found/i],
    ["NotReadableError", "camera", "in-use", /in use/i],
    ["TrackStartError", "mic", "in-use", /in use/i],
    ["DeviceUnsupportedError", "camera", "unsupported", /doesn't support/i],
    ["WeirdError", "mic", "unavailable", /couldn't start your microphone/i],
  ])("%s (%s) -> %s", (name, kind, code, text) => {
    const d = describeDeviceError({ name, message: "raw internal text" }, kind);
    expect(d.code).toBe(code);
    expect(d.message).toMatch(text);
    expect(d.message).not.toMatch(/raw internal text/);
  });
  test("a permission message without a recognised name still counts as denied", () => {
    expect(describeDeviceError(new Error("Permission denied by system"), "mic").code).toBe(
      "denied",
    );
  });
  test("handles null/undefined errors", () => {
    expect(describeDeviceError(undefined, "camera").code).toBe("unavailable");
  });
});
