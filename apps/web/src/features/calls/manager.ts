import type { CallDto, CallKind, CallSignal, IceServer } from '@zevora/contracts';
import { toast } from 'sonner';
import { liveSocket } from '../chat/live';
import { emitWithAck, type ChatSocket } from '../chat/socket';
import { closeCallNotification } from './call-notifications';
import { startRingtone, stopRingtone } from './ringtone';
import { toPeer, useCallStore, type CallPeer } from './store';

/**
 * Browser side of a one-to-one call. The server only rings people and relays negotiation
 * messages; audio and video travel directly between the two browsers (or via a TURN relay).
 *
 * The video transceiver always exists (sendrecv), so turning the camera on or sharing the
 * screen is a `replaceTrack`, never a renegotiation.
 */
interface Session {
  callId: string;
  pc: RTCPeerConnection | null;
  /** Resolves once the peer connection exists, so early signals wait instead of being dropped. */
  ready: Promise<RTCPeerConnection>;
  resolveReady: (pc: RTCPeerConnection) => void;
  mic: MediaStreamTrack | null;
  cam: MediaStreamTrack | null;
  screen: MediaStreamTrack | null;
  videoSender: RTCRtpSender | null;
  candidates: RTCIceCandidateInit[];
  queue: Promise<void>;
  remote: MediaStream;
}

let session: Session | null = null;
const store = () => useCallStore.getState();

/** Your own microphone on the current call, for note taking. */
export const callMic = () =>
  session?.mic ? { track: session.mic, muted: !session.mic.enabled } : null;

function fail(message: string) {
  toast.error(message);
}

function describeMediaError(error: unknown): string {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError') return 'Allow microphone and camera access to make calls.';
  if (name === 'NotFoundError') return 'No microphone or camera was found.';
  return 'Could not start your microphone or camera.';
}

function newSession(callId: string, mic: MediaStreamTrack | null, cam: MediaStreamTrack | null) {
  let resolveReady!: (pc: RTCPeerConnection) => void;
  const ready = new Promise<RTCPeerConnection>((resolve) => {
    resolveReady = resolve;
  });
  const s: Session = {
    callId,
    pc: null,
    ready,
    resolveReady,
    mic,
    cam,
    screen: null,
    videoSender: null,
    candidates: [],
    queue: Promise.resolve(),
    remote: new MediaStream(),
  };
  return s;
}

function syncLocalStream(s: Session) {
  const tracks = [s.mic, s.screen ?? s.cam].filter((t): t is MediaStreamTrack => !!t);
  // Only the picture matters for the preview; audio would echo.
  const video = tracks.filter((t) => t.kind === 'video');
  store().patch({ localStream: video.length ? new MediaStream(video) : null });
}

function sendMediaState() {
  const s = session;
  const socket = liveSocket.connected();
  if (!s || !socket) return;
  const { micOn, camOn, screenOn } = store();
  socket.emit('call:media-state', {
    callId: s.callId,
    audio: micOn,
    video: camOn,
    screen: screenOn,
  });
}

function createPeer(
  s: Session,
  socket: ChatSocket,
  iceServers: IceServer[],
  role: 'caller' | 'callee',
) {
  const pc = new RTCPeerConnection({ iceServers });
  s.pc = pc;
  if (s.mic) pc.addTrack(s.mic, new MediaStream([s.mic]));
  // The caller owns the video m-line. The callee adopts the offered one once it arrives
  // (a transceiver made with addTransceiver is not matched to an incoming offer).
  if (role === 'caller') {
    const video = pc.addTransceiver('video', { direction: 'sendrecv' });
    s.videoSender = video.sender;
    if (s.cam) void video.sender.replaceTrack(s.cam);
  }

  pc.ontrack = (event) => {
    if (!s.remote.getTracks().includes(event.track)) s.remote.addTrack(event.track);
    store().patch({ remoteStream: s.remote });
  };
  pc.onicecandidate = (event) => {
    const candidate = event.candidate ? event.candidate.toJSON() : null;
    void emitWithAck(socket, 'call:signal', {
      callId: s.callId,
      data: { type: 'candidate', candidate },
    }).catch(() => undefined);
  };
  pc.onconnectionstatechange = () => {
    if (session !== s) return;
    if (pc.connectionState === 'connected' && store().phase !== 'active') {
      store().patch({ phase: 'active', startedAt: Date.now() });
      sendMediaState();
    } else if (pc.connectionState === 'failed') {
      toast.error('The call lost its connection.');
      void endCall();
    }
  };
  store().patch({ remoteStream: s.remote });
  s.resolveReady(pc);
  return pc;
}

/** Signals are applied one at a time, in order, once the peer connection exists. */
function enqueue(s: Session, job: (pc: RTCPeerConnection) => Promise<void>) {
  s.queue = s.queue
    .then(async () => job(await s.ready))
    .catch((error: unknown) => console.warn('call signalling failed', error));
}

function onSignal(callId: string, data: CallSignal) {
  const s = session;
  const socket = liveSocket.connected();
  if (!s || s.callId !== callId || !socket) return;
  enqueue(s, async (pc) => {
    if (data.type === 'candidate') {
      const init = data.candidate;
      if (!init) return;
      if (pc.remoteDescription) await pc.addIceCandidate(init);
      else s.candidates.push(init);
      return;
    }
    await pc.setRemoteDescription({ type: data.type, sdp: data.sdp });
    for (const c of s.candidates.splice(0)) await pc.addIceCandidate(c);
    if (data.type === 'offer') {
      const video = pc.getTransceivers().find((t) => t.receiver.track.kind === 'video');
      if (video) {
        video.direction = 'sendrecv';
        s.videoSender = video.sender;
        await video.sender.replaceTrack(s.screen ?? s.cam);
      }
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await emitWithAck(socket, 'call:signal', {
        callId,
        data: { type: 'answer', sdp: answer.sdp ?? '' },
      });
    }
  });
}

function teardown() {
  const s = session;
  session = null;
  stopRingtone();
  if (!s) return;
  for (const track of [s.mic, s.cam, s.screen]) track?.stop();
  s.pc?.close();
}

function finish(notice: string | null) {
  const callId = useCallStore.getState().call?.id;
  if (callId) void closeCallNotification(callId);
  teardown();
  useCallStore.getState().reset(notice);
  if (notice) {
    setTimeout(() => {
      if (useCallStore.getState().notice === notice) useCallStore.setState({ notice: null });
    }, 3500);
  }
}

const CAMERA = { width: { ideal: 1280 }, height: { ideal: 720 } };

async function getMedia(kind: CallKind) {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: kind === 'VIDEO' ? { ...CAMERA, facingMode: store().facing } : false,
    });
    return {
      mic: stream.getAudioTracks()[0] ?? null,
      cam: stream.getVideoTracks()[0] ?? null,
    };
  } catch (error) {
    fail(describeMediaError(error));
    return null;
  }
}

export async function startCall(conversationId: string, kind: CallKind, peer: CallPeer) {
  const socket = liveSocket.connected();
  if (store().phase !== 'idle') return;
  if (!socket) return fail("You're offline. Try again once you're reconnected.");
  if (!navigator.mediaDevices?.getUserMedia) {
    return fail('Calls need a secure (https) connection and a supported browser.');
  }
  store().patch({ phase: 'outgoing', kind, peer, notice: null });
  const media = await getMedia(kind);
  if (!media) return store().reset();
  const ack = await emitWithAck<{ call: CallDto; iceServers: IceServer[] }>(socket, 'call:invite', {
    conversationId,
    kind,
  }).catch(() => null);
  if (!ack?.ok) {
    media.mic?.stop();
    media.cam?.stop();
    store().reset();
    return fail(ack && !ack.ok ? ack.error.message : 'Could not place the call.');
  }
  const s = newSession(ack.data.call.id, media.mic, media.cam);
  session = s;
  store().patch({
    call: ack.data.call,
    micOn: true,
    camOn: !!media.cam,
  });
  syncLocalStream(s);
  createPeer(s, socket, ack.data.iceServers, 'caller');
}

export function onIncoming(call: CallDto, from: CallPeer) {
  if (store().phase !== 'idle') return;
  store().patch({ phase: 'incoming', call, kind: call.kind, peer: toPeer(from), notice: null });
  startRingtone();
}

export async function acceptCall() {
  const { call, phase } = store();
  const socket = liveSocket.connected();
  if (!call || phase !== 'incoming' || !socket) return;
  stopRingtone();
  void closeCallNotification(call.id);
  store().patch({ phase: 'connecting' });
  let media = await getMedia(call.kind);
  if (!media && call.kind === 'VIDEO') media = await getMedia('VOICE');
  if (!media) {
    void emitWithAck(socket, 'call:reject', { callId: call.id }).catch(() => undefined);
    return store().reset();
  }
  // Prepare the connection before telling the caller, so their offer can't arrive first.
  const s = newSession(call.id, media.mic, media.cam);
  session = s;
  store().patch({ micOn: true, camOn: !!media.cam });
  syncLocalStream(s);
  const ack = await emitWithAck<{ call: CallDto; iceServers: IceServer[] }>(socket, 'call:accept', {
    callId: call.id,
  }).catch(() => null);
  if (!ack?.ok) {
    finish(ack && !ack.ok ? ack.error.message : 'Could not join the call.');
    return;
  }
  createPeer(s, socket, ack.data.iceServers, 'callee');
}

export async function declineCall() {
  const { call } = store();
  const socket = liveSocket.connected();
  if (call && socket) void emitWithAck(socket, 'call:reject', { callId: call.id }).catch(() => 0);
  finish(null);
}

export async function endCall() {
  const { call, phase } = store();
  const socket = liveSocket.connected();
  if (call && socket) {
    // Hanging up before anyone answered is a cancel, which the server records as a missed call.
    const event = phase === 'outgoing' ? 'call:reject' : 'call:end';
    void emitWithAck(socket, event, { callId: call.id }).catch(() => undefined);
  }
  finish(null);
}

export function toggleMic() {
  const s = session;
  if (!s?.mic) return;
  s.mic.enabled = !s.mic.enabled;
  store().patch({ micOn: s.mic.enabled });
  sendMediaState();
}

export async function toggleCamera() {
  const s = session;
  if (!s?.videoSender) return;
  if (s.cam) {
    s.cam.stop();
    s.cam = null;
    if (!s.screen) await s.videoSender.replaceTrack(null);
    store().patch({ camOn: false });
  } else {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: store().facing },
      });
      s.cam = stream.getVideoTracks()[0] ?? null;
      if (s.cam && !s.screen) await s.videoSender.replaceTrack(s.cam);
      store().patch({ camOn: !!s.cam });
    } catch (error) {
      return fail(describeMediaError(error));
    }
  }
  syncLocalStream(s);
  sendMediaState();
}

/** Switches between the front and back camera (phones), keeping the call going. */
export async function flipCamera() {
  const s = session;
  if (!s?.videoSender || !s.cam) return;
  const next = store().facing === 'user' ? 'environment' : 'user';
  try {
    // The old camera must be released first: phones cannot open both at once.
    s.cam.stop();
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { ...CAMERA, facingMode: { ideal: next } },
    });
    s.cam = stream.getVideoTracks()[0] ?? null;
    if (s.cam && !s.screen) await s.videoSender.replaceTrack(s.cam);
    store().patch({ facing: next, camOn: !!s.cam });
  } catch (error) {
    // Fall back to whatever camera still opens rather than leaving the call blank.
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: CAMERA });
      s.cam = stream.getVideoTracks()[0] ?? null;
      if (s.cam && !s.screen) await s.videoSender.replaceTrack(s.cam);
      store().patch({ camOn: !!s.cam });
    } catch {
      store().patch({ camOn: false });
    }
    fail(describeMediaError(error));
  }
  syncLocalStream(s);
  sendMediaState();
}

export async function stopScreenShare() {
  const s = session;
  if (!s?.screen) return;
  s.screen.stop();
  s.screen = null;
  await s.videoSender?.replaceTrack(s.cam);
  store().patch({ screenOn: false });
  syncLocalStream(s);
  sendMediaState();
}

export async function toggleScreenShare() {
  const s = session;
  if (!s?.videoSender) return;
  if (s.screen) return stopScreenShare();
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    const track = stream.getVideoTracks()[0];
    if (!track) return;
    s.screen = track;
    // The browser's own "Stop sharing" bar ends the track.
    track.addEventListener('ended', () => void stopScreenShare());
    await s.videoSender.replaceTrack(track);
    store().patch({ screenOn: true });
    syncLocalStream(s);
    sendMediaState();
  } catch (error) {
    // Cancelling the picker is not an error.
    if (!(error instanceof DOMException && error.name === 'NotAllowedError')) {
      fail('Could not share your screen.');
    }
  }
}

const REASON_TEXT: Record<string, string | null> = {
  ENDED: null,
  DECLINED: 'Call declined',
  CANCELLED: null,
  MISSED: 'No answer',
  DISCONNECTED: 'The call lost its connection',
};

/** Wire the server's call events to the manager. Returns an unsubscribe. */
export function bindCalls(socket: ChatSocket): () => void {
  socket.on('call:incoming', ({ call, from }) => onIncoming(call, from));
  socket.on('call:accepted', ({ callId }) => {
    const s = session;
    if (!s || s.callId !== callId) return;
    store().patch({ phase: 'connecting' });
    enqueue(s, async (pc) => {
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await emitWithAck(socket, 'call:signal', {
        callId,
        data: { type: 'offer', sdp: offer.sdp ?? '' },
      });
    });
  });
  socket.on('call:signal', ({ callId, data }) => onSignal(callId, data));
  socket.on('call:media-state', ({ callId, audio, video, screen }) => {
    if (store().call?.id === callId) store().patch({ remote: { audio, video, screen } });
  });
  socket.on('call:ended', ({ callId, reason }) => {
    if (store().call?.id !== callId) return;
    finish(REASON_TEXT[reason] ?? null);
  });
  socket.on('call:answered-elsewhere', ({ callId }) => {
    if (store().call?.id === callId && store().phase === 'incoming') finish(null);
  });
  socket.on('disconnect', () => {
    if (store().phase !== 'idle') finish('The call lost its connection');
  });
  return () => {
    if (store().phase !== 'idle') finish(null);
  };
}
