// Turns a getUserMedia / LiveKit device failure into user-facing words. Never shows raw error text.
const LABEL = { mic: "microphone", camera: "camera" };

export function describeDeviceError(err, kind) {
  const what = LABEL[kind] || "device";
  const name = String(err?.name || "");
  if (
    /NotAllowed|PermissionDenied|SecurityError/i.test(name) ||
    /permission/i.test(String(err?.message))
  )
    return {
      code: "denied",
      message: `Access to your ${what} was blocked. Allow it in your browser's site settings (the icon next to the address bar), then try again.`,
    };
  if (/NotFound|DevicesNotFound|OverconstrainedError/i.test(name))
    return {
      code: "not-found",
      message: `No ${what} was found. Connect one and try again.`,
    };
  if (/NotReadable|TrackStart|AbortError/i.test(name))
    return {
      code: "in-use",
      message: `Your ${what} is in use by another app or can't be started. Close the other app and try again.`,
    };
  if (/DeviceUnsupported|NotSupported/i.test(name))
    return { code: "unsupported", message: `Your browser doesn't support using a ${what} here.` };
  return { code: "unavailable", message: `Couldn't start your ${what}. Please try again.` };
}
