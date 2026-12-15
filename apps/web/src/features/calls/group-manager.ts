import type { CallKind, GroupCallDto, GroupCallJoin } from '@zevora/contracts';
import { Room, RoomEvent, Track } from 'livekit-client';
import { toast } from 'sonner';
import { liveSocket } from '../chat/live';
import { emitWithAck, type ChatSocket } from '../chat/socket';
import { useCallStore } from './store';
import { useGroupCallStore } from './group-store';
import { closeCallNotification } from './call-notifications';
import { startRingtone, stopRingtone } from './ringtone';

const store = () => useGroupCallStore.getState();

let room: Room | null = null;

/** Your own microphone on the current group call, for note taking. */
export function groupCallMic() {
  const publication = room?.localParticipant.getTrackPublication(Track.Source.Microphone);
  const track = publication?.track?.mediaStreamTrack;
  return track ? { track, muted: publication.isMuted } : null;
}

function describe(error: unknown): string {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError') return 'Allow microphone and camera access to join calls.';
  if (name === 'NotFoundError') return 'No microphone or camera was found.';
  return 'Could not join the call.';
}

function cleanup() {
  stopRingtone();
  const current = room;
  room = null;
  void current?.disconnect();
  store().patch({
    phase: 'idle',
    conversationId: null,
    room: null,
    startedAt: null,
    tick: 0,
    facing: 'user',
  });
}

async function connect(conversationId: string, kind: CallKind, grant: GroupCallJoin) {
  const next = new Room({ adaptiveStream: true, dynacast: true });
  room = next;
  const bump = () => useGroupCallStore.setState((s) => ({ tick: s.tick + 1 }));
  for (const event of [
    RoomEvent.ParticipantConnected,
    RoomEvent.ParticipantDisconnected,
    RoomEvent.TrackSubscribed,
    RoomEvent.TrackUnsubscribed,
    RoomEvent.TrackMuted,
    RoomEvent.TrackUnmuted,
    RoomEvent.LocalTrackPublished,
    RoomEvent.LocalTrackUnpublished,
    RoomEvent.ActiveSpeakersChanged,
  ]) {
    next.on(event, bump);
  }
  next.on(RoomEvent.Disconnected, () => {
    if (room === next) cleanup();
  });
  store().patch({
    phase: 'joining',
    conversationId,
    kind,
    room: next,
    incoming: null,
  });
  try {
    await next.connect(grant.livekit.url, grant.livekit.token);
    await next.localParticipant.setMicrophoneEnabled(true);
    if (kind === 'VIDEO') await next.localParticipant.setCameraEnabled(true).catch(() => undefined);
  } catch (error) {
    const socket = liveSocket.connected();
    if (socket) void emitWithAck(socket, 'groupcall:leave', { conversationId }).catch(() => 0);
    cleanup();
    toast.error(describe(error));
    return;
  }
  stopRingtone();
  store().patch({
    phase: 'active',
    startedAt: new Date(grant.call.startedAt).getTime(),
  });
}

function guard(): ChatSocket | null {
  if (store().phase !== 'idle' || useCallStore.getState().phase !== 'idle') {
    toast.error('Finish your current call first.');
    return null;
  }
  const socket = liveSocket.connected();
  if (!socket) toast.error("You're offline. Try again once you're reconnected.");
  return socket;
}

export async function startGroupCall(conversationId: string, kind: CallKind) {
  const socket = guard();
  if (!socket) return;
  store().patch({ phase: 'joining', conversationId, kind });
  const ack = await emitWithAck<GroupCallJoin>(socket, 'groupcall:start', {
    conversationId,
    kind,
  }).catch(() => null);
  if (!ack?.ok) {
    cleanup();
    return void toast.error(ack && !ack.ok ? ack.error.message : 'Could not start the call.');
  }
  await connect(conversationId, ack.data.call.kind, ack.data);
}

export async function joinGroupCall(conversationId: string) {
  const socket = guard();
  if (!socket) return;
  stopRingtone();
  void closeCallNotification(`g-${conversationId}`);
  store().patch({ phase: 'joining', conversationId });
  const ack = await emitWithAck<GroupCallJoin>(socket, 'groupcall:join', { conversationId }).catch(
    () => null,
  );
  if (!ack?.ok) {
    cleanup();
    return void toast.error(ack && !ack.ok ? ack.error.message : 'Could not join the call.');
  }
  await connect(conversationId, ack.data.call.kind, ack.data);
}

export function dismissGroupCall() {
  stopRingtone();
  store().patch({ incoming: null });
}

export async function leaveGroupCall() {
  const conversationId = store().conversationId;
  const socket = liveSocket.connected();
  if (conversationId && socket) {
    void emitWithAck(socket, 'groupcall:leave', { conversationId }).catch(() => undefined);
  }
  cleanup();
}

const bump = () => useGroupCallStore.setState((s) => ({ tick: s.tick + 1 }));

export async function toggleGroupMic() {
  const lp = room?.localParticipant;
  if (!lp) return;
  await lp.setMicrophoneEnabled(!lp.isMicrophoneEnabled).catch(() => toast.error(describe(null)));
  bump();
}

export async function toggleGroupCamera() {
  const lp = room?.localParticipant;
  if (!lp) return;
  try {
    await lp.setCameraEnabled(!lp.isCameraEnabled);
  } catch (error) {
    toast.error(describe(error));
  }
  bump();
}

/** Front/back camera on a phone, without leaving the call. */
export async function flipGroupCamera() {
  const track = room?.localParticipant.getTrackPublication(Track.Source.Camera)?.videoTrack;
  if (!track) return;
  const next = store().facing === 'user' ? 'environment' : 'user';
  try {
    await track.restartTrack({ facingMode: next });
    store().patch({ facing: next });
  } catch (error) {
    toast.error(describe(error));
  }
  bump();
}

export async function toggleGroupScreen() {
  const lp = room?.localParticipant;
  if (!lp) return;
  try {
    await lp.setScreenShareEnabled(!lp.isScreenShareEnabled);
  } catch (error) {
    // Cancelling the picker is not an error.
    if (!(error instanceof DOMException && error.name === 'NotAllowedError')) {
      toast.error('Could not share your screen.');
    }
  }
  bump();
}

/** Ask the server which call (if any) is running in a group, e.g. when its chat opens. */
export async function refreshGroupCall(conversationId: string) {
  const socket = liveSocket.connected();
  if (!socket) return;
  const ack = await emitWithAck<{ call: GroupCallDto | null }>(socket, 'groupcall:state', {
    conversationId,
  }).catch(() => null);
  if (ack?.ok) store().setActive(conversationId, ack.data.call);
}

export function bindGroupCalls(socket: ChatSocket): () => void {
  socket.on('groupcall:incoming', ({ call, from }) => {
    store().setActive(call.conversationId, call);
    if (store().phase !== 'idle' || useCallStore.getState().phase !== 'idle') return;
    store().patch({ incoming: { call, from } });
    startRingtone();
  });
  socket.on('groupcall:updated', ({ conversationId, call }) => {
    store().setActive(conversationId, call);
    if (!call && store().incoming === null) stopRingtone();
  });
  // A reconnect gets a new socket id, so reclaim our seat in the call we are still on.
  socket.on('connect', () => {
    const { phase, conversationId } = store();
    if (phase === 'active' && conversationId) {
      void emitWithAck(socket, 'groupcall:join', { conversationId }).catch(() => undefined);
    }
  });
  return () => {
    if (store().phase !== 'idle') cleanup();
    store().patch({ incoming: null, active: {} });
  };
}
