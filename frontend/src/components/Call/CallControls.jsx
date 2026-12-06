import { Lock, Mic, MicOff, PhoneOff, Video, VideoOff } from "lucide-react";
import { cn } from "../../utils/cn";

function RoundButton({ on, danger, disabled, label, onClick, children, title }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      aria-pressed={on === undefined ? undefined : on}
      title={title || label}
      className={cn(
        "flex h-11 w-11 items-center justify-center rounded-full border transition",
        "focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 focus:ring-offset-background",
        "disabled:cursor-not-allowed disabled:opacity-50",
        danger
          ? "border-transparent bg-destructive text-destructive-foreground hover:brightness-110"
          : on
            ? "border-white/20 bg-white/15 text-foreground hover:bg-white/20"
            : "border-white/10 bg-white/[0.04] text-muted-foreground hover:bg-white/[0.08]",
      )}
    >
      {children}
    </button>
  );
}

/** Microphone, camera and leave. The microphone is disabled (with a lock) while the server has it muted. */
export function CallControls({
  micOn,
  cameraOn,
  micAllowed,
  busy,
  onToggleMic,
  onToggleCamera,
  onLeave,
}) {
  return (
    <div
      role="toolbar"
      aria-label="Call controls"
      className="flex items-center justify-center gap-3"
    >
      <RoundButton
        on={micOn}
        disabled={busy || (!micAllowed && !micOn)}
        label={micOn ? "Turn off microphone" : "Turn on microphone"}
        title={!micAllowed ? "Muted by the host or a moderator" : undefined}
        onClick={onToggleMic}
      >
        {!micAllowed && !micOn ? (
          <Lock className="h-5 w-5" aria-hidden="true" />
        ) : micOn ? (
          <Mic className="h-5 w-5" aria-hidden="true" />
        ) : (
          <MicOff className="h-5 w-5" aria-hidden="true" />
        )}
      </RoundButton>
      <RoundButton
        on={cameraOn}
        disabled={busy}
        label={cameraOn ? "Turn off camera" : "Turn on camera"}
        onClick={onToggleCamera}
      >
        {cameraOn ? (
          <Video className="h-5 w-5" aria-hidden="true" />
        ) : (
          <VideoOff className="h-5 w-5" aria-hidden="true" />
        )}
      </RoundButton>
      <RoundButton danger label="Leave call" onClick={onLeave}>
        <PhoneOff className="h-5 w-5" aria-hidden="true" />
      </RoundButton>
    </div>
  );
}

export default CallControls;
