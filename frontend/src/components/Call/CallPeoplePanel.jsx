import { Mic, MicOff, PhoneOff, Video, VideoOff, Volume2, VolumeX } from "lucide-react";
import { Sidebar } from "../Sidebar/Sidebar";
import { EmptyState } from "../EmptyState";
import { Button } from "../Buttons/Button";
import { RoleBadge } from "../RoleBadge";
import { useCall } from "../../context/CallContext";

function Status({ on, OnIcon, OffIcon, label }) {
  const Icon = on ? OnIcon : OffIcon;
  return (
    <span
      title={`${label} ${on ? "on" : "off"}`}
      className={on ? "text-foreground" : "text-muted-foreground/60"}
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
      <span className="sr-only">{`${label} ${on ? "on" : "off"}`}</span>
    </span>
  );
}

/**
 * Everyone's call status, plus the moderation controls for the host and moderators. The buttons are shown by
 * role for convenience only: the server checks the caller's real role on every action (a moderator can't
 * moderate the host or another moderator, and mute-all never silences the host or moderators).
 */
export function CallPeoplePanel({ currentUserId, role }) {
  const call = useCall();
  const people = call.callParticipants;
  const canModerate = call.canModerate;

  const canTarget = (p) => {
    if (!canModerate || p.id === currentUserId) return false;
    return role === "host" ? true : p.role === "participant"; // moderators: participants only
  };

  if (!call.enabled)
    return (
      <Sidebar className="p-4">
        <EmptyState
          icon={VolumeX}
          title="Calls aren't enabled"
          description="This server isn't set up for voice and video calls."
        />
      </Sidebar>
    );

  return (
    <Sidebar className="p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">Call</h2>
          <p className="text-[11px] uppercase tracking-widest text-muted-foreground">
            {people.filter((p) => p.inCall).length} in call{call.muteAll ? " · everyone muted" : ""}
          </p>
        </div>
        {canModerate && (
          <div className="flex gap-1.5">
            <Button
              size="sm"
              variant="outline"
              onClick={call.muteAll}
              aria-label="Mute all participants"
            >
              <VolumeX className="h-4 w-4" aria-hidden="true" /> Mute all
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={call.unmuteAll}
              aria-label="Unmute all participants"
              disabled={
                !call.muteAll && !people.some((p) => p.serverMuted && p.role === "participant")
              }
            >
              <Volume2 className="h-4 w-4" aria-hidden="true" /> Unmute all
            </Button>
          </div>
        )}
      </div>

      {people.length === 0 ? (
        <EmptyState title="No one here yet" />
      ) : (
        <ul className="flex-1 space-y-1 overflow-y-auto pr-1" aria-label="Call status">
          {people.map((p) => (
            <li
              key={p.id}
              className="flex items-center justify-between gap-2 rounded-xl px-2 py-2 hover:bg-white/[0.03]"
            >
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 truncate text-sm font-medium">
                  {p.username}
                  {p.id === currentUserId && (
                    <span className="text-xs text-muted-foreground">(you)</span>
                  )}
                  <RoleBadge role={p.role} />
                </p>
                <p className="text-xs text-muted-foreground">
                  {p.blocked
                    ? "Removed from call"
                    : p.inCall
                      ? p.connected
                        ? "In call"
                        : "Reconnecting…"
                      : "Not in call"}
                  {p.serverMuted && p.role === "participant" ? " · muted by host" : ""}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {p.inCall && (
                  <>
                    <Status on={p.mic} OnIcon={Mic} OffIcon={MicOff} label="Microphone" />
                    <Status on={p.camera} OnIcon={Video} OffIcon={VideoOff} label="Camera" />
                  </>
                )}
                {canTarget(p) && (
                  <>
                    {p.serverMuted ? (
                      <button
                        type="button"
                        className="rounded-lg p-1.5 hover:bg-white/10"
                        aria-label={`Unmute ${p.username}`}
                        onClick={() => call.unmute(p.id)}
                      >
                        <Volume2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="rounded-lg p-1.5 hover:bg-white/10"
                        aria-label={`Mute ${p.username}`}
                        onClick={() => call.mute(p.id)}
                      >
                        <VolumeX className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                    {p.blocked ? (
                      <button
                        type="button"
                        className="rounded-lg px-2 py-1 text-xs hover:bg-white/10"
                        aria-label={`Allow ${p.username} back into the call`}
                        onClick={() => call.allowBack(p.id)}
                      >
                        Allow back
                      </button>
                    ) : (
                      p.inCall && (
                        <button
                          type="button"
                          className="rounded-lg p-1.5 text-destructive hover:bg-destructive/10"
                          aria-label={`Remove ${p.username} from the call`}
                          onClick={() => call.removeFromCall(p.id)}
                        >
                          <PhoneOff className="h-4 w-4" aria-hidden="true" />
                        </button>
                      )
                    )}
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Sidebar>
  );
}

export default CallPeoplePanel;
