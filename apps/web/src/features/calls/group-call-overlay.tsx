'use client';

import { Track, type Participant } from 'livekit-client';
import {
  Mic,
  MicOff,
  MonitorUp,
  MonitorX,
  PhoneOff,
  SwitchCamera,
  Users,
  Video,
  VideoOff,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { UserAvatar } from '../chat/components/user-avatar';
import {
  dismissGroupCall,
  groupCallMic,
  joinGroupCall,
  leaveGroupCall,
  flipGroupCamera,
  toggleGroupCamera,
  toggleGroupMic,
  toggleGroupScreen,
} from './group-manager';
import { useCanFlipCamera } from './use-can-flip';
import { CallNotes } from './call-notes';
import { useGroupCallStore } from './group-store';

function avatarOf(participant: Participant): string | null {
  try {
    return (
      (JSON.parse(participant.metadata ?? '{}') as { avatarUrl?: string | null }).avatarUrl ?? null
    );
  } catch {
    return null;
  }
}

/** Plays one LiveKit track in an element and detaches it again on the way out. */
function TrackView({
  participant,
  source,
  contain,
  className,
}: {
  participant: Participant;
  source: Track.Source;
  contain?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const facing = useGroupCallStore((s) => s.facing);
  const track = participant.getTrackPublication(source)?.track;
  useEffect(() => {
    const el = ref.current;
    if (!el || !track) return;
    track.attach(el);
    return () => {
      track.detach(el);
    };
  }, [track]);
  if (!track) return null;
  return (
    <video
      ref={ref}
      autoPlay
      playsInline
      muted={participant.isLocal}
      data-testid={`${source}-${participant.isLocal ? 'local' : 'remote'}`}
      className={cn(
        'absolute inset-0 size-full bg-black',
        contain ? 'object-contain' : 'object-cover',
        participant.isLocal &&
          source === Track.Source.Camera &&
          facing === 'user' &&
          '-scale-x-100',
        className,
      )}
    />
  );
}

/** Remote voices; local audio is never played back to its owner. */
function RemoteAudio({ participant }: { participant: Participant }) {
  const ref = useRef<HTMLAudioElement>(null);
  const track = participant.getTrackPublication(Track.Source.Microphone)?.track;
  useEffect(() => {
    const el = ref.current;
    if (!el || !track || participant.isLocal) return;
    track.attach(el);
    return () => {
      track.detach(el);
    };
  }, [track, participant.isLocal]);
  return participant.isLocal ? null : <audio ref={ref} autoPlay />;
}

function Tile({
  participant,
  source,
  onSelect,
  selectLabel,
  className,
}: {
  participant: Participant;
  source: Track.Source;
  /** Makes the tile tappable (enlarge, or go back to the grid). */
  onSelect?: () => void;
  selectLabel?: string;
  className?: string;
}) {
  const isScreen = source === Track.Source.ScreenShare;
  const showsPicture =
    !!participant.getTrackPublication(source)?.track &&
    !(source === Track.Source.Camera && !participant.isCameraEnabled);
  const name = participant.name || 'Someone';
  return (
    <div
      data-testid="group-tile"
      {...(onSelect
        ? {
            role: 'button',
            tabIndex: 0,
            'aria-label': selectLabel,
            onClick: onSelect,
            onKeyDown: (e: React.KeyboardEvent) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onSelect();
              }
            },
          }
        : {})}
      className={cn(
        'relative min-h-0 overflow-hidden rounded-2xl bg-neutral-900',
        onSelect && 'cursor-pointer',
        participant.isSpeaking && !isScreen && 'ring-2 ring-primary',
        className,
      )}
    >
      {showsPicture ? (
        <TrackView participant={participant} source={source} contain={isScreen} />
      ) : null}
      {!showsPicture ? (
        <div className="absolute inset-0 grid place-items-center">
          <UserAvatar
            name={name}
            seed={participant.identity}
            url={avatarOf(participant)}
            size="lg"
          />
        </div>
      ) : null}
      <div className="absolute bottom-2 left-2 flex items-center gap-1.5 rounded-full bg-black/60 px-2.5 py-1 text-xs">
        {!participant.isMicrophoneEnabled && !isScreen ? <MicOff className="size-3" /> : null}
        {participant.isLocal ? 'You' : name}
        {isScreen ? ' · screen' : ''}
      </div>
    </div>
  );
}

function Control({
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

function GroupWindow() {
  const phase = useGroupCallStore((s) => s.phase);
  const room = useGroupCallStore((s) => s.room);
  const conversationId = useGroupCallStore((s) => s.conversationId);
  useGroupCallStore((s) => s.tick); // re-render when the room changes
  // Tap a picture to enlarge it (your own, usually); tap it again to go back to the grid.
  const [focusId, setFocusId] = useState<string | null>(null);
  const canFlip = useCanFlipCamera(!!room?.localParticipant.isCameraEnabled);
  if (!room) return null;
  const lp = room.localParticipant;
  const people: Participant[] = [lp, ...room.remoteParticipants.values()];
  const sharing = people.filter((p) => p.isScreenShareEnabled);
  const canShare = typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia;
  const focused =
    sharing.length === 0 && people.length > 1 ? people.find((p) => p.identity === focusId) : null;

  return (
    <div
      role="dialog"
      aria-label="Group call"
      aria-modal="true"
      className="fixed inset-0 z-[60] flex flex-col bg-neutral-950 text-white"
    >
      <div className="flex items-center gap-2 p-4 text-sm text-white/80" aria-live="polite">
        <Users className="size-4" />
        {phase === 'joining' ? 'Joining…' : `${people.length} in the call`}
        {phase === 'active' && conversationId ? (
          <div className="relative z-10 ml-auto">
            <div className="absolute -top-3 right-0">
              <CallNotes conversationId={conversationId} getMic={groupCallMic} />
            </div>
          </div>
        ) : null}
      </div>
      <div
        className={cn(
          'grid min-h-0 flex-1 gap-3 px-4',
          sharing.length > 0 ? 'grid-rows-[3fr_1fr]' : '',
        )}
      >
        {sharing.length > 0 ? (
          <div className="grid min-h-0 gap-3">
            {sharing.map((p) => (
              <Tile
                key={`${p.identity}-screen`}
                participant={p}
                source={Track.Source.ScreenShare}
              />
            ))}
          </div>
        ) : null}
        {focused ? (
          <div className="flex min-h-0 flex-col gap-3">
            <Tile
              participant={focused}
              source={Track.Source.Camera}
              onSelect={() => setFocusId(null)}
              selectLabel="Back to everyone"
              className="flex-1"
            />
            <div className="flex h-28 shrink-0 gap-2 overflow-x-auto">
              {people
                .filter((p) => p !== focused)
                .map((p) => (
                  <Tile
                    key={p.identity}
                    participant={p}
                    source={Track.Source.Camera}
                    onSelect={() => setFocusId(p.identity)}
                    selectLabel={`Enlarge ${p.isLocal ? 'your camera' : (p.name ?? 'their camera')}`}
                    className="w-20 shrink-0"
                  />
                ))}
            </div>
          </div>
        ) : (
          <div
            className={cn(
              'grid min-h-0 gap-3',
              sharing.length > 0
                ? 'auto-cols-fr grid-flow-col'
                : people.length <= 1
                  ? 'grid-cols-1'
                  : people.length <= 4
                    ? 'grid-cols-1 sm:grid-cols-2'
                    : 'grid-cols-2 lg:grid-cols-3',
            )}
          >
            {people.map((p) => (
              <Tile
                key={p.identity}
                participant={p}
                source={Track.Source.Camera}
                {...(sharing.length === 0 && people.length > 1
                  ? {
                      onSelect: () => setFocusId(p.identity),
                      selectLabel: `Enlarge ${p.isLocal ? 'your camera' : (p.name ?? 'their camera')}`,
                    }
                  : {})}
              />
            ))}
          </div>
        )}
      </div>
      {people.map((p) => (
        <RemoteAudio key={p.identity} participant={p} />
      ))}
      <div className="flex items-center justify-center gap-3 p-5">
        <Control
          label={lp.isMicrophoneEnabled ? 'Mute microphone' : 'Unmute microphone'}
          active={lp.isMicrophoneEnabled}
          onClick={() => void toggleGroupMic()}
        >
          {lp.isMicrophoneEnabled ? <Mic /> : <MicOff />}
        </Control>
        <Control
          label={lp.isCameraEnabled ? 'Turn camera off' : 'Turn camera on'}
          active={lp.isCameraEnabled}
          onClick={() => void toggleGroupCamera()}
        >
          {lp.isCameraEnabled ? <Video /> : <VideoOff />}
        </Control>
        {lp.isCameraEnabled && canFlip ? (
          <Control label="Flip camera" active onClick={() => void flipGroupCamera()}>
            <SwitchCamera />
          </Control>
        ) : null}
        {canShare ? (
          <Control
            label={lp.isScreenShareEnabled ? 'Stop sharing screen' : 'Share screen'}
            active={!lp.isScreenShareEnabled}
            onClick={() => void toggleGroupScreen()}
          >
            {lp.isScreenShareEnabled ? <MonitorX /> : <MonitorUp />}
          </Control>
        ) : null}
        <Control label="Leave call" danger onClick={() => void leaveGroupCall()}>
          <PhoneOff />
        </Control>
      </div>
    </div>
  );
}

function IncomingGroupCard() {
  const incoming = useGroupCallStore((s) => s.incoming);
  if (!incoming) return null;
  return (
    <div
      role="alertdialog"
      aria-label="Incoming group call"
      className="glass fixed top-4 right-4 z-[60] w-[min(22rem,calc(100vw-2rem))] rounded-2xl border p-4 shadow-xl"
    >
      <div className="flex items-center gap-3">
        <UserAvatar
          name={incoming.from.displayName}
          seed={incoming.from.id}
          url={incoming.from.avatarUrl}
          size="lg"
        />
        <div className="min-w-0">
          <p className="truncate font-display font-bold">{incoming.from.displayName}</p>
          <p className="text-sm text-muted-foreground">
            Started a group {incoming.call.kind === 'VIDEO' ? 'video' : 'voice'} call
          </p>
        </div>
      </div>
      <div className="mt-4 flex gap-2">
        <Button variant="outline" className="flex-1" onClick={dismissGroupCall}>
          Not now
        </Button>
        <Button
          variant="brand"
          className="flex-1"
          onClick={() => void joinGroupCall(incoming.call.conversationId)}
        >
          Join
        </Button>
      </div>
    </div>
  );
}

export function GroupCallOverlay() {
  const phase = useGroupCallStore((s) => s.phase);
  return (
    <>
      <IncomingGroupCard />
      {phase !== 'idle' ? <GroupWindow /> : null}
    </>
  );
}
