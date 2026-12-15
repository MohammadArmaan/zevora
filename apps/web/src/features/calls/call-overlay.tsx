'use client';

import {
  Mic,
  MicOff,
  MonitorUp,
  MonitorX,
  Phone,
  PhoneOff,
  SwitchCamera,
  Video,
  VideoOff,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { UserAvatar } from '../chat/components/user-avatar';
import {
  acceptCall,
  callMic,
  declineCall,
  endCall,
  toggleCamera,
  toggleMic,
  toggleScreenShare,
  flipCamera,
} from './manager';
import { useCanFlipCamera } from './use-can-flip';
import { CallNotes } from './call-notes';
import { useCallStore } from './store';

function useStream(stream: MediaStream | null) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el && el.srcObject !== stream) el.srcObject = stream;
  }, [stream]);
  return ref;
}

function Timer({ since }: { since: number | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const total = since ? Math.max(0, Math.floor((now - since) / 1000)) : 0;
  const m = Math.floor(total / 60);
  const s = String(total % 60).padStart(2, '0');
  return <span className="tabular-nums">{`${m}:${s}`}</span>;
}

function RoundButton({
  label,
  onClick,
  active = true,
  danger = false,
  children,
}: {
  label: string;
  onClick: () => void;
  active?: boolean;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        'grid size-12 place-items-center rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:outline-none',
        danger
          ? 'bg-red-600 text-white hover:bg-red-500'
          : active
            ? 'bg-white/15 text-white hover:bg-white/25'
            : 'bg-white text-neutral-900 hover:bg-white/85',
      )}
    >
      {children}
    </button>
  );
}

function IncomingCard() {
  const { peer, kind } = useCallStore();
  if (!peer) return null;
  return (
    <div
      role="alertdialog"
      aria-label="Incoming call"
      className="glass fixed top-4 right-4 z-[60] w-[min(22rem,calc(100vw-2rem))] rounded-2xl border p-4 shadow-xl"
    >
      <div className="flex items-center gap-3">
        <UserAvatar name={peer.displayName} seed={peer.id} url={peer.avatarUrl} size="lg" />
        <div className="min-w-0">
          <p className="truncate font-display font-bold">{peer.displayName}</p>
          <p className="text-sm text-muted-foreground">
            Incoming {kind === 'VIDEO' ? 'video' : 'voice'} call…
          </p>
        </div>
      </div>
      <div className="mt-4 flex gap-2">
        <Button
          variant="outline"
          className="flex-1 text-red-600"
          onClick={() => void declineCall()}
          aria-label="Decline call"
        >
          <PhoneOff /> Decline
        </Button>
        <Button
          variant="brand"
          className="flex-1"
          onClick={() => void acceptCall()}
          aria-label="Accept call"
        >
          {kind === 'VIDEO' ? <Video /> : <Phone />} Accept
        </Button>
      </div>
    </div>
  );
}

/** The small picture in the corner: tall like a phone on small screens, wide on larger ones. */
const PIP_CLASS =
  'absolute right-4 bottom-4 z-20 aspect-[9/16] w-24 cursor-pointer rounded-xl border border-white/20 object-cover shadow-lg sm:aspect-video sm:w-48';

function CallWindow() {
  const s = useCallStore();
  const remoteRef = useStream(s.remoteStream);
  const localRef = useStream(s.localStream);
  // Tap the small picture to swap the two, like Instagram: your own camera fills the screen.
  const [swapped, setSwapped] = useState(false);
  const canFlip = useCanFlipCamera(s.camOn);
  const canShare = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia;
  if (!s.peer) return null;

  const remoteShowsPicture = s.remote.video || s.remote.screen;
  const status =
    s.phase === 'outgoing' ? (
      'Calling…'
    ) : s.phase === 'connecting' ? (
      'Connecting…'
    ) : (
      <Timer since={s.startedAt} />
    );

  return (
    <div
      role="dialog"
      aria-label="Call"
      aria-modal="true"
      className="fixed inset-0 z-[60] flex flex-col bg-neutral-950 text-white"
    >
      <div className="relative min-h-0 flex-1">
        {/* One element carries both picture and sound, so it stays mounted even for voice calls. */}
        <video
          ref={remoteRef}
          autoPlay
          playsInline
          data-testid="remote-video"
          onClick={swapped ? () => setSwapped(false) : undefined}
          className={cn(
            'bg-black',
            swapped
              ? PIP_CLASS
              : cn(
                  'absolute inset-0 size-full',
                  s.remote.screen ? 'object-contain' : 'object-cover',
                ),
            !remoteShowsPicture && 'invisible',
          )}
        />
        {!remoteShowsPicture && !swapped ? (
          <div className="absolute inset-0 grid place-items-center">
            <div className="flex flex-col items-center gap-4 text-center">
              <UserAvatar
                name={s.peer.displayName}
                seed={s.peer.id}
                url={s.peer.avatarUrl}
                size="lg"
                className="scale-[2] [&>*]:shadow-lg"
              />
              <p className="mt-8 font-display text-2xl font-bold">{s.peer.displayName}</p>
            </div>
          </div>
        ) : null}

        <div className="absolute inset-x-0 top-0 z-10 flex items-center justify-between bg-gradient-to-b from-black/60 to-transparent p-4">
          <div>
            <p className="font-display font-bold">{s.peer.displayName}</p>
            <p className="text-sm text-white/75" aria-live="polite">
              {status}
              {s.remote.screen ? ' · sharing their screen' : ''}
              {!s.remote.audio && s.phase === 'active' ? ' · muted' : ''}
            </p>
          </div>
        </div>

        {s.phase === 'active' && s.call ? (
          <div className="absolute top-20 right-4 z-10 sm:top-4">
            <CallNotes conversationId={s.call.conversationId} getMic={callMic} />
          </div>
        ) : null}

        {swapped && !remoteShowsPicture ? (
          <button
            type="button"
            aria-label="Show their picture full screen"
            onClick={() => setSwapped(false)}
            className="absolute right-4 bottom-4 z-20 grid aspect-[9/16] w-24 place-items-center rounded-xl border border-white/20 bg-neutral-900 shadow-lg sm:aspect-video sm:w-48"
          >
            <UserAvatar name={s.peer.displayName} seed={s.peer.id} url={s.peer.avatarUrl} />
          </button>
        ) : null}
        {s.localStream ? (
          <video
            ref={localRef}
            autoPlay
            playsInline
            muted
            data-testid="local-video"
            onClick={swapped ? undefined : () => setSwapped(true)}
            aria-label={swapped ? undefined : 'Show your camera full screen'}
            className={cn(
              'bg-black',
              swapped ? 'absolute inset-0 size-full object-cover' : cn(PIP_CLASS, 'cursor-pointer'),
              !s.screenOn && s.facing === 'user' && '-scale-x-100',
            )}
          />
        ) : null}
        {/* A real button on top of the small picture: taps on bare <video> are unreliable on iOS. */}
        {s.localStream || swapped ? (
          <button
            type="button"
            aria-label={swapped ? 'Show their picture full screen' : 'Show your camera full screen'}
            onClick={() => setSwapped((v) => !v)}
            className="absolute right-4 bottom-4 z-30 aspect-[9/16] w-24 cursor-pointer rounded-xl sm:aspect-video sm:w-48"
          />
        ) : null}
      </div>

      <div className="flex items-center justify-center gap-3 bg-neutral-950 p-5">
        <RoundButton
          label={s.micOn ? 'Mute microphone' : 'Unmute microphone'}
          active={s.micOn}
          onClick={toggleMic}
        >
          {s.micOn ? <Mic /> : <MicOff />}
        </RoundButton>
        <RoundButton
          label={s.camOn ? 'Turn camera off' : 'Turn camera on'}
          active={s.camOn}
          onClick={() => void toggleCamera()}
        >
          {s.camOn ? <Video /> : <VideoOff />}
        </RoundButton>
        {s.camOn && canFlip ? (
          <RoundButton label="Flip camera" active onClick={() => void flipCamera()}>
            <SwitchCamera />
          </RoundButton>
        ) : null}
        {canShare ? (
          <RoundButton
            label={s.screenOn ? 'Stop sharing screen' : 'Share screen'}
            active={!s.screenOn}
            onClick={() => void toggleScreenShare()}
          >
            {s.screenOn ? <MonitorX /> : <MonitorUp />}
          </RoundButton>
        ) : null}
        <RoundButton label="End call" danger onClick={() => void endCall()}>
          <PhoneOff />
        </RoundButton>
      </div>
    </div>
  );
}

export function CallOverlay() {
  const phase = useCallStore((s) => s.phase);
  const notice = useCallStore((s) => s.notice);
  return (
    <>
      {phase === 'incoming' ? <IncomingCard /> : null}
      {phase === 'outgoing' || phase === 'connecting' || phase === 'active' ? <CallWindow /> : null}
      {notice && phase === 'idle' ? (
        <div
          role="status"
          className="glass fixed top-4 left-1/2 z-[60] -translate-x-1/2 rounded-full border px-4 py-2 text-sm font-medium shadow-lg"
        >
          {notice}
        </div>
      ) : null}
    </>
  );
}
