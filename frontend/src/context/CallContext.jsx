import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import socketService from "../services/socketService";
import { useRoom } from "./RoomContext";
import { describeDeviceError } from "../calls/deviceErrors";

/**
 * Audio/video call state for the current room. Audio and video travel over WebRTC through the SFU; this
 * context only uses Socket.IO for app events (join/leave, status, moderation). The server is authoritative:
 *  - whether the microphone is allowed comes from the server's call_state (`serverMuted`), never from here;
 *  - moderation buttons are shown by role, but the server re-checks every action;
 *  - nothing is switched on automatically: joining a call connects only; the user enables mic/camera.
 *
 * status: idle | joining | connected | reconnecting | error
 */
const CallContext = createContext(null);

// livekit-client is large: it is downloaded only when someone actually joins a call, never for a plain room.
const loadLiveKitSession = async (creds, callbacks) => {
  const { createLiveKitSession } = await import("../calls/livekitSession");
  return createLiveKitSession(creds, callbacks);
};
const JOIN_TIMEOUT_MS = 12_000;
const EMPTY_STATE = { enabled: false, muteAll: false, participants: [] };

export function CallProvider({ children, createSession = loadLiveKitSession }) {
  const room = useRoom();
  const { userId, role, connectionStatus } = room;
  const [serverState, setServerState] = useState(EMPTY_STATE);
  const [status, setStatus] = useState("idle");
  const [tiles, setTiles] = useState([]);
  const [deviceErrors, setDeviceErrors] = useState({ mic: null, camera: null });
  const [error, setError] = useState("");

  const statusRef = useRef("idle");
  statusRef.current = status;
  const sessionRef = useRef(null);
  const wantedRef = useRef(false); // the user is (or wants to be) in the call: drives reconnect
  const joinTimer = useRef(null);
  const generation = useRef(0); // a newer connect supersedes an older, still-connecting one

  const me = serverState.participants.find((p) => p.id === userId) || null;
  const local = tiles.find((t) => t.isLocal) || null;
  const micOn = status === "connected" && Boolean(local?.micOn);
  const cameraOn = status === "connected" && Boolean(local?.cameraOn);
  const micAllowed = !me?.serverMuted;
  const blocked = Boolean(me?.blocked);
  const canModerate = role === "host" || role === "moderator";

  const teardown = useCallback(async () => {
    generation.current += 1;
    clearTimeout(joinTimer.current);
    const s = sessionRef.current;
    sessionRef.current = null;
    setTiles([]);
    if (s) {
      try {
        await s.disconnect();
      } catch {
        /* already gone */
      }
    }
  }, []);

  const reset = useCallback(
    async (nextStatus = "idle") => {
      wantedRef.current = false;
      await teardown();
      setDeviceErrors({ mic: null, camera: null });
      setStatus(nextStatus);
    },
    [teardown],
  );

  const connect = useCallback(
    async (creds) => {
      const gen = ++generation.current;
      clearTimeout(joinTimer.current);
      const previous = sessionRef.current;
      sessionRef.current = null;
      if (previous) await previous.disconnect().catch(() => {});
      try {
        const session = await createSession(creds, {
          onParticipants: (list) => generation.current === gen && setTiles(list),
          onConnectionState: (s) => {
            if (generation.current !== gen) return;
            if (s === "reconnecting") setStatus("reconnecting");
            else if (s === "connected") setStatus("connected");
            else if (s === "disconnected" && wantedRef.current) {
              // The media connection dropped for good: ask the server for fresh credentials.
              setStatus("reconnecting");
              socketService.emit("call_join");
            }
          },
          onDeviceError: ({ kind, error: err }) =>
            generation.current === gen &&
            setDeviceErrors((d) => ({ ...d, [kind]: describeDeviceError(err, kind) })),
        });
        if (generation.current !== gen || !wantedRef.current) {
          await session.disconnect().catch(() => {});
          return;
        }
        sessionRef.current = session;
        setStatus("connected");
        setError("");
      } catch {
        if (generation.current !== gen) return;
        wantedRef.current = false;
        setStatus("error");
        setError("Couldn't connect to the call. Check your connection and try again.");
      }
    },
    [createSession],
  );

  // ---- server events ------------------------------------------------------------------------------
  useEffect(() => {
    if (connectionStatus !== "connected" && connectionStatus !== "reconnecting") return undefined;
    const offs = [
      socketService.on("call_state", (s) => s && setServerState(s)),
      socketService.on("call_credentials", (creds) => {
        if (wantedRef.current) connect(creds);
      }),
      socketService.on("call_forced_mute", async ({ allowed } = {}) => {
        if (allowed === false) {
          try {
            await sessionRef.current?.setMicrophone(false);
          } catch {
            /* the server already revoked publishing */
          }
          toast.info("The host or a moderator muted your microphone.");
        } else if (allowed === true) {
          toast.info("You can use your microphone again.");
        }
      }),
      socketService.on("call_ended", ({ reason } = {}) => {
        if (reason === "removed") toast.warning("You were removed from the call.");
        reset("idle");
      }),
      // Back on the socket after a drop: the server kept our call session for a short grace period.
      socketService.on("room_state", () => {
        socketService.emit("call_get_state");
        if (wantedRef.current) socketService.emit("call_join");
      }),
      socketService.on("error_event", (err) => {
        if (
          ["CALL_UNAVAILABLE", "CALL_FULL", "CALL_BLOCKED"].includes(err?.code) &&
          statusRef.current === "joining"
        ) {
          wantedRef.current = false;
          clearTimeout(joinTimer.current);
          setStatus("error");
          setError(err.message || "Couldn't join the call.");
        }
      }),
    ];
    socketService.emit("call_get_state");
    return () => offs.forEach((off) => off());
  }, [connectionStatus, connect, reset]);

  // Show the server what our devices are doing (display-only: the server never trusts this for permissions).
  useEffect(() => {
    if (status === "connected")
      socketService.emit("call_media_state", { mic: micOn, camera: cameraOn });
  }, [status, micOn, cameraOn]);

  // Leaving the room page / unmounting ends the media session.
  useEffect(
    () => () => {
      wantedRef.current = false;
      generation.current += 1;
      clearTimeout(joinTimer.current);
      sessionRef.current?.disconnect?.();
      sessionRef.current = null;
    },
    [],
  );

  // ---- user actions -------------------------------------------------------------------------------
  const join = useCallback(() => {
    if (wantedRef.current || !serverState.enabled) return;
    wantedRef.current = true;
    setError("");
    setStatus("joining");
    socketService.emit("call_join");
    clearTimeout(joinTimer.current);
    joinTimer.current = setTimeout(() => {
      if (sessionRef.current || !wantedRef.current) return;
      wantedRef.current = false;
      setStatus("error");
      setError("The call took too long to start. Please try again.");
    }, JOIN_TIMEOUT_MS);
  }, [serverState.enabled]);

  const leave = useCallback(async () => {
    socketService.emit("call_leave");
    await reset("idle");
  }, [reset]);

  const toggle = useCallback(
    async (kind) => {
      const session = sessionRef.current;
      if (!session || status !== "connected") return;
      const on = kind === "mic" ? micOn : cameraOn;
      setDeviceErrors((d) => ({ ...d, [kind]: null }));
      if (!on && kind === "mic" && !micAllowed) {
        setDeviceErrors((d) => ({
          ...d,
          mic: { code: "muted", message: "The host or a moderator has muted the microphones." },
        }));
        return;
      }
      try {
        await (kind === "mic" ? session.setMicrophone(!on) : session.setCamera(!on));
      } catch (err) {
        setDeviceErrors((d) => ({ ...d, [kind]: describeDeviceError(err, kind) }));
      }
    },
    [status, micOn, cameraOn, micAllowed],
  );
  const toggleMic = useCallback(() => toggle("mic"), [toggle]);
  const toggleCamera = useCallback(() => toggle("camera"), [toggle]);
  const dismissDeviceError = useCallback(
    (kind) => setDeviceErrors((d) => ({ ...d, [kind]: null })),
    [],
  );

  // Moderation: the server validates the caller's role on every one of these.
  const moderation = useMemo(
    () => ({
      muteAll: () => socketService.emit("call_mute_all"),
      unmuteAll: () => socketService.emit("call_unmute_all"),
      mute: (id) => socketService.emit("call_mute", { userId: id }),
      unmute: (id) => socketService.emit("call_unmute", { userId: id }),
      removeFromCall: (id) => socketService.emit("call_remove", { userId: id }),
      allowBack: (id) => socketService.emit("call_allow", { userId: id }),
    }),
    [],
  );

  const value = useMemo(
    () => ({
      enabled: serverState.enabled,
      status,
      error,
      inCall: status === "connected" || status === "reconnecting",
      muteAll: serverState.muteAll,
      callParticipants: serverState.participants,
      tiles,
      micOn,
      cameraOn,
      micAllowed,
      blocked,
      deviceErrors,
      canModerate,
      join,
      leave,
      toggleMic,
      toggleCamera,
      dismissDeviceError,
      ...moderation,
    }),
    [
      serverState,
      status,
      error,
      tiles,
      micOn,
      cameraOn,
      micAllowed,
      blocked,
      deviceErrors,
      canModerate,
      join,
      leave,
      toggleMic,
      toggleCamera,
      dismissDeviceError,
      moderation,
    ],
  );

  return <CallContext.Provider value={value}>{children}</CallContext.Provider>;
}

export function useCall() {
  const ctx = useContext(CallContext);
  if (!ctx) throw new Error("useCall must be used inside <CallProvider>");
  return ctx;
}

export default CallContext;
