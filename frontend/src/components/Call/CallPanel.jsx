import { useState } from "react";
import { AlertTriangle, ChevronDown, ChevronUp, Phone, X } from "lucide-react";
import { Button } from "../Buttons/Button";
import { Spinner } from "../Loader";
import { VideoGrid } from "./VideoGrid";
import { CallControls } from "./CallControls";
import { useCall } from "../../context/CallContext";

/**
 * The call area under the player. Idle: a slim "Join call" banner (nothing starts on its own). In a call: the
 * participant grid plus controls. It sits BELOW the player and never covers it, so the watch session stays
 * usable the whole time; on phones it simply stacks under the player.
 */
export function CallPanel() {
  const call = useCall();
  const [collapsed, setCollapsed] = useState(false);
  if (!call.enabled) return null; // calls aren't configured on this server: say nothing

  const inCallCount = call.callParticipants.filter((p) => p.inCall).length;
  const deviceErrors = ["mic", "camera"]
    .map((k) => call.deviceErrors[k] && { kind: k, ...call.deviceErrors[k] })
    .filter(Boolean);

  if (call.status === "idle" || call.status === "error") {
    return (
      <section
        aria-label="Voice and video call"
        className="rounded-2xl border border-white/10 bg-white/[0.03] p-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="flex items-center gap-2 text-sm">
            <Phone className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            {inCallCount > 0 ? `${inCallCount} in the call` : "Voice & video call"}
            <span className="text-xs text-muted-foreground">
              · your camera and microphone stay off until you turn them on
            </span>
          </p>
          <Button size="sm" onClick={call.join} disabled={call.blocked}>
            Join call
          </Button>
        </div>
        {call.blocked && (
          <p role="status" className="mt-2 text-xs text-warning">
            You were removed from the call by the host or a moderator.
          </p>
        )}
        {call.status === "error" && (
          <p role="alert" className="mt-2 flex items-start gap-1.5 text-xs text-destructive">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {call.error}
          </p>
        )}
      </section>
    );
  }

  if (call.status === "joining") {
    return (
      <section
        aria-label="Voice and video call"
        className="flex items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.03] p-3 text-sm text-muted-foreground"
        role="status"
      >
        <Spinner /> Joining the call…
      </section>
    );
  }

  return (
    <section
      aria-label="Voice and video call"
      className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-3"
    >
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">
          Call · {call.tiles.length} {call.tiles.length === 1 ? "person" : "people"}
        </h2>
        <button
          type="button"
          onClick={() => setCollapsed((c) => !c)}
          aria-expanded={!collapsed}
          className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs text-muted-foreground hover:bg-white/5 hover:text-foreground"
        >
          {collapsed ? (
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {collapsed ? "Show video" : "Hide video"}
        </button>
      </div>

      {call.status === "reconnecting" && (
        <p role="status" className="rounded-lg bg-warning/10 px-3 py-2 text-xs text-warning">
          Reconnecting to the call… your camera and microphone are off until you're back.
        </p>
      )}
      {call.muteAll && !call.micAllowed && (
        <p role="status" className="rounded-lg bg-white/[0.06] px-3 py-2 text-xs">
          The host has muted everyone. You can turn your camera on, but your microphone is off until
          they unmute the room.
        </p>
      )}
      {deviceErrors.map((e) => (
        <div
          key={e.kind}
          role="alert"
          className="flex items-start justify-between gap-2 rounded-lg bg-destructive/10 px-3 py-2 text-xs"
        >
          <span className="flex items-start gap-1.5">
            <AlertTriangle
              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive"
              aria-hidden="true"
            />
            {e.message}
          </span>
          <button
            type="button"
            aria-label={`Dismiss ${e.kind} message`}
            onClick={() => call.dismissDeviceError(e.kind)}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ))}

      {!collapsed && <VideoGrid tiles={call.tiles} />}
      <CallControls
        micOn={call.micOn}
        cameraOn={call.cameraOn}
        micAllowed={call.micAllowed}
        busy={call.status !== "connected"}
        onToggleMic={call.toggleMic}
        onToggleCamera={call.toggleCamera}
        onLeave={call.leave}
      />
    </section>
  );
}

export default CallPanel;
