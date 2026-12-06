import { CallService } from "./CallService.js";
import { LiveKitSfu } from "./LiveKitSfu.js";

/**
 * Builds the call service. Calls are enabled only when LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET
 * are ALL set; otherwise the service exists but reports `enabled: false` and every join is refused with
 * CALL_UNAVAILABLE (the rest of the app is unaffected). `sfu` can be injected (tests use a fake).
 */
export function createCallService({ config, rooms, events, logger, sfu }) {
  const c = config.calls;
  let client = sfu;
  if (client === undefined) {
    const configured = Boolean(c.url && c.apiKey && c.apiSecret);
    if (c.url || c.apiKey || c.apiSecret) {
      if (!configured) logger?.warn?.("Calls disabled: LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET must all be set.");
      else if (!/^wss?:\/\//i.test(c.url)) logger?.warn?.("Calls disabled: LIVEKIT_URL must start with ws:// or wss://.");
    }
    client = configured && /^wss?:\/\//i.test(c.url) ? new LiveKitSfu({ url: c.url, apiKey: c.apiKey, apiSecret: c.apiSecret }) : null;
  }
  return new CallService({ sfu: client, config: c, rooms, events, logger });
}
