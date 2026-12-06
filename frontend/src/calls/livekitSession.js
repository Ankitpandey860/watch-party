import { Room, RoomEvent, Track } from "livekit-client";

// The ONLY file that talks to livekit-client. Everything else sees this small interface, so a different
// SFU client (or a fake in tests) can replace it:
//
//   createSession({ url, token }, callbacks) -> Promise<{
//     setMicrophone(enabled), setCamera(enabled), startAudio(), disconnect()
//   }>
//   callbacks: onParticipants(tiles), onConnectionState("connected"|"reconnecting"|"disconnected"),
//              onDeviceError({ kind: "mic"|"camera", error })
//
// A tile: { identity, name, isLocal, micOn, cameraOn, speaking, videoTrack } (videoTrack has attach/detach).
// Connecting never turns a device on: the user enables the microphone/camera explicitly.

function tileOf(p, isLocal) {
  const cam = p.getTrackPublication?.(Track.Source.Camera);
  return {
    identity: p.identity,
    name: p.name || p.identity,
    isLocal,
    micOn: Boolean(p.isMicrophoneEnabled),
    cameraOn: Boolean(p.isCameraEnabled),
    speaking: Boolean(p.isSpeaking),
    videoTrack: cam && !cam.isMuted ? cam.videoTrack || null : null,
  };
}

export async function createLiveKitSession({ url, token }, callbacks = {}) {
  const room = new Room({ adaptiveStream: true, dynacast: true });
  const audioEls = new Map(); // track sid -> <audio>

  const publish = () => {
    const tiles = [tileOf(room.localParticipant, true)];
    for (const p of room.remoteParticipants.values()) tiles.push(tileOf(p, false));
    callbacks.onParticipants?.(tiles);
  };

  const attachAudio = (track) => {
    if (track.kind !== Track.Kind.Audio || audioEls.has(track.sid)) return;
    const el = track.attach();
    el.style.display = "none";
    document.body.appendChild(el);
    audioEls.set(track.sid, el);
  };
  const detachAudio = (track) => {
    track.detach?.();
    audioEls.get(track.sid)?.remove();
    audioEls.delete(track.sid);
  };

  room
    .on(RoomEvent.ParticipantConnected, publish)
    .on(RoomEvent.ParticipantDisconnected, publish)
    .on(RoomEvent.TrackSubscribed, (track) => {
      attachAudio(track);
      publish();
    })
    .on(RoomEvent.TrackUnsubscribed, (track) => {
      detachAudio(track);
      publish();
    })
    .on(RoomEvent.TrackMuted, publish)
    .on(RoomEvent.TrackUnmuted, publish)
    .on(RoomEvent.LocalTrackPublished, publish)
    .on(RoomEvent.LocalTrackUnpublished, publish)
    .on(RoomEvent.ActiveSpeakersChanged, publish)
    .on(RoomEvent.Reconnecting, () => callbacks.onConnectionState?.("reconnecting"))
    .on(RoomEvent.Reconnected, () => {
      callbacks.onConnectionState?.("connected");
      publish();
    })
    .on(RoomEvent.Disconnected, () => callbacks.onConnectionState?.("disconnected"))
    .on(RoomEvent.MediaDevicesError, (error, kind) =>
      callbacks.onDeviceError?.({ kind: kind === "videoinput" ? "camera" : "mic", error }),
    );

  await room.connect(url, token, { autoSubscribe: true });
  room.startAudio().catch(() => {}); // allowed: connecting happened in a click handler
  publish();

  return {
    setMicrophone: (enabled) => room.localParticipant.setMicrophoneEnabled(enabled),
    setCamera: (enabled) => room.localParticipant.setCameraEnabled(enabled),
    startAudio: () => room.startAudio(),
    disconnect() {
      for (const el of audioEls.values()) el.remove();
      audioEls.clear();
      room.removeAllListeners();
      return room.disconnect();
    },
  };
}

export default createLiveKitSession;
