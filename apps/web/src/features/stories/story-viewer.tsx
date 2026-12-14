'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  STORY_BACKGROUNDS,
  STORY_FILTERS,
  STORY_REACTIONS,
  STORY_TRACKS,
  type StoryDto,
  type StoryGroup,
} from '@zevora/contracts';
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Music,
  Send,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { UserAvatar } from '@/features/chat/components/user-avatar';
import { formatTime } from '@/features/chat/format';
import { errorMessage } from '@/lib/api/errors';
import { cn } from '@/lib/utils';
import { storiesApi, storiesKey, trackUrl } from './api';
import { FramedVideo } from './framed-video';

const STILL_MS = 6_000;
const WITH_MUSIC_MS = 12_000;
const TICK_MS = 50;

/** Full-screen playback of one person after another. */
export function StoryViewer({
  groups,
  start,
  onClose,
}: {
  /** A snapshot taken on opening, so a refresh cannot reload what is playing. */
  groups: StoryGroup[];
  start: number;
  onClose: () => void;
}) {
  const [at, setAt] = useState(() => {
    const unseen = groups[start]!.stories.findIndex((s) => !s.seen);
    return { group: start, story: Math.max(0, unseen) };
  });
  const [muted, setMuted] = useState(false);
  const group = groups[at.group]!;
  const story = group.stories[at.story]!;

  const next = () => {
    if (at.story + 1 < group.stories.length) setAt({ ...at, story: at.story + 1 });
    else if (at.group + 1 < groups.length) setAt({ group: at.group + 1, story: 0 });
    else onClose();
  };
  const previous = () => {
    if (at.story > 0) setAt({ ...at, story: at.story - 1 });
    else if (at.group > 0) setAt({ group: at.group - 1, story: 0 });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="top-0 left-0 flex h-dvh w-screen max-w-none translate-x-0 translate-y-0 justify-center gap-0 rounded-none border-0 !bg-black p-0 text-white sm:max-w-none [&>button:last-child]:hidden"
        onKeyDown={(e) => {
          if ((e.target as HTMLElement).tagName === 'INPUT') return;
          if (e.key === 'ArrowRight') next();
          if (e.key === 'ArrowLeft') previous();
        }}
      >
        <DialogTitle className="sr-only">Story by {group.author.displayName}</DialogTitle>
        <DialogDescription className="sr-only">Arrow keys move between stories</DialogDescription>
        <Slide
          // A new story starts from a clean slate: progress, reply box and media.
          key={story.id}
          group={group}
          index={at.story}
          story={story}
          muted={muted}
          onMute={() => setMuted((v) => !v)}
          onNext={next}
          onPrevious={previous}
          onClose={onClose}
        />
      </DialogContent>
    </Dialog>
  );
}

function Slide({
  group,
  index,
  story,
  muted,
  onMute,
  onNext,
  onPrevious,
  onClose,
}: {
  group: StoryGroup;
  index: number;
  story: StoryDto;
  muted: boolean;
  onMute: () => void;
  onNext: () => void;
  onPrevious: () => void;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [progress, setProgress] = useState(0);
  const [held, setHeld] = useState(false);
  const [reply, setReply] = useState('');
  const [typing, setTyping] = useState(false);
  const [viewersOpen, setViewersOpen] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const paused = held || typing || viewersOpen;
  const song = story.audioUrl ?? (story.trackId ? trackUrl(story.trackId) : null);
  const track = STORY_TRACKS.find((t) => t.id === story.trackId);

  useEffect(() => {
    if (!group.mine && !story.seen) {
      void storiesApi
        .view(story.id)
        .then(() => queryClient.invalidateQueries({ queryKey: storiesKey }))
        .catch(() => undefined);
    }
  }, [story.id, story.seen, group.mine, queryClient]);

  useEffect(() => {
    for (const el of [video.current, audio.current]) {
      if (!el) continue;
      if (paused) el.pause();
      // Autoplay can be refused (e.g. data saver); the story still advances.
      else void el.play().catch(() => undefined);
    }
  }, [paused]);

  // Pictures and text run on a clock; videos report their own position.
  const length = song ? WITH_MUSIC_MS : STILL_MS;
  useEffect(() => {
    if (paused || story.kind === 'VIDEO') return;
    const id = setInterval(() => setProgress((p) => Math.min(1, p + TICK_MS / length)), TICK_MS);
    return () => clearInterval(id);
  }, [paused, story.kind, length]);
  const next = useRef(onNext);
  useEffect(() => {
    next.current = onNext;
  });
  useEffect(() => {
    if (progress >= 1) next.current();
  }, [progress]);

  const answer = useMutation({
    mutationFn: (input: { text: string; reaction: boolean }) =>
      storiesApi.reply(story.id, { ...input, clientMessageId: crypto.randomUUID() }),
    onSuccess: (_, input) =>
      toast.success(input.reaction ? `Sent ${input.text}` : 'Reply sent to your chat'),
    onError: (error) => toast.error(errorMessage(error)),
  });
  const send = () => {
    const text = reply.trim();
    if (!text) return;
    answer.mutate({ text, reaction: false });
    setReply('');
    setTyping(false);
    (document.activeElement as HTMLElement | null)?.blur();
  };

  const remove = useMutation({
    mutationFn: () => storiesApi.remove(story.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: storiesKey });
      onClose();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const viewers = useQuery({
    queryKey: ['story-viewers', story.id],
    queryFn: () => storiesApi.viewers(story.id),
    enabled: viewersOpen,
  });

  const hold = {
    onPointerDown: () => setHeld(true),
    onPointerUp: () => setHeld(false),
    onPointerLeave: () => setHeld(false),
    onPointerCancel: () => setHeld(false),
  };

  return (
    <div className="relative flex h-full w-full max-w-md flex-col">
      <div className="absolute inset-x-0 top-0 z-20 grid gap-2 bg-gradient-to-b from-black/70 to-transparent p-3">
        <div className="flex gap-1">
          {group.stories.map((s, i) => (
            <span key={s.id} className="h-1 flex-1 overflow-hidden rounded-full bg-white/30">
              <span
                className="block h-full bg-white"
                style={{ width: `${i < index ? 100 : i > index ? 0 : progress * 100}%` }}
              />
            </span>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <UserAvatar
            name={group.author.displayName}
            seed={group.author.id}
            url={group.author.avatarUrl}
            size="sm"
          />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold">
              {group.mine ? 'Your story' : group.author.displayName}
            </p>
            <p className="truncate text-xs text-white/70">
              {formatTime(story.createdAt)}
              {song ? (
                <span className="ml-2 inline-flex items-center gap-1">
                  <Music className="size-3" /> {track?.title ?? 'Their song'}
                </span>
              ) : null}
            </p>
          </div>
          {song || story.kind === 'VIDEO' ? (
            <button type="button" aria-label={muted ? 'Unmute' : 'Mute'} onClick={onMute}>
              {muted ? <VolumeX className="size-5" /> : <Volume2 className="size-5" />}
            </button>
          ) : null}
          {group.mine ? (
            <button
              type="button"
              aria-label="Delete story"
              onClick={() => window.confirm('Delete this story?') && remove.mutate()}
            >
              <Trash2 className="size-5" />
            </button>
          ) : null}
          <button type="button" aria-label="Close" onClick={onClose}>
            <X className="size-6" />
          </button>
        </div>
      </div>

      <div
        className="grid min-h-0 flex-1 touch-none place-items-center overflow-hidden select-none"
        style={
          story.kind === 'TEXT' ? { background: STORY_BACKGROUNDS[story.background] } : undefined
        }
        {...hold}
      >
        {story.kind === 'VIDEO' && story.mediaUrl && story.framing ? (
          // Stories made with framing sit in a 9:16 frame, exactly as the author arranged them.
          <div className="size-full" style={{ containerType: 'size' }}>
            <div className="grid size-full place-items-center">
              <FramedVideo
                src={story.mediaUrl}
                videoRef={video}
                framing={story.framing}
                filter={STORY_FILTERS[story.filter]}
                // A chosen song replaces the video's own sound.
                muted={muted || !!song}
                onTimeUpdate={(el) => {
                  if (el.duration) setProgress(el.currentTime / el.duration);
                }}
                onEnded={onNext}
              />
            </div>
          </div>
        ) : story.kind === 'VIDEO' && story.mediaUrl ? (
          <video
            ref={video}
            src={story.mediaUrl}
            autoPlay
            playsInline
            // A chosen song replaces the video's own sound.
            muted={muted || !!song}
            className="size-full object-contain"
            style={{ filter: STORY_FILTERS[story.filter] }}
            onTimeUpdate={(e) => {
              const el = e.currentTarget;
              if (el.duration) setProgress(el.currentTime / el.duration);
            }}
            onEnded={onNext}
          />
        ) : story.mediaUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={story.mediaUrl}
            alt={story.caption || 'Story'}
            draggable={false}
            className="size-full object-contain"
            style={{ filter: STORY_FILTERS[story.filter] }}
          />
        ) : (
          <p className="px-8 text-center font-display text-3xl font-bold break-words whitespace-pre-wrap">
            {story.caption}
          </p>
        )}
      </div>
      {song ? (
        <audio
          ref={audio}
          src={song}
          autoPlay
          muted={muted}
          // Starts where the author chose, and loops back to that point.
          onLoadedMetadata={(e) => {
            e.currentTarget.currentTime = story.audioStartMs / 1000;
          }}
          onEnded={(e) => {
            e.currentTarget.currentTime = story.audioStartMs / 1000;
            void e.currentTarget.play().catch(() => undefined);
          }}
        />
      ) : null}

      <button
        type="button"
        aria-label="Previous story"
        onClick={onPrevious}
        className="absolute inset-y-24 left-0 z-10 flex w-1/4 items-center pl-2 text-white/60"
      >
        <ChevronLeft className="size-6" />
      </button>
      <button
        type="button"
        aria-label="Next story"
        onClick={onNext}
        className="absolute inset-y-24 right-0 z-10 flex w-1/4 items-center justify-end pr-2 text-white/60"
      >
        <ChevronRight className="size-6" />
      </button>

      <div className="relative z-20 grid gap-2 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {story.kind !== 'TEXT' && story.caption ? (
          <p className="text-center text-sm break-words whitespace-pre-wrap">{story.caption}</p>
        ) : null}
        {group.mine ? (
          <>
            {viewersOpen ? (
              <ul className="max-h-48 overflow-y-auto rounded-2xl bg-white/10 p-2">
                {viewers.data?.items.map((v) => (
                  <li key={v.id} className="flex items-center gap-2 p-1.5 text-sm">
                    <UserAvatar name={v.displayName} seed={v.id} url={v.avatarUrl} size="sm" />
                    <span className="flex-1 truncate">{v.displayName}</span>
                    <span className="text-xs text-white/60">{formatTime(v.viewedAt)}</span>
                  </li>
                ))}
                {viewers.data?.items.length === 0 ? (
                  <li className="p-2 text-sm text-white/70">No views yet.</li>
                ) : null}
              </ul>
            ) : null}
            <button
              type="button"
              aria-expanded={viewersOpen}
              onClick={() => setViewersOpen((v) => !v)}
              className="mx-auto flex items-center gap-1.5 text-sm"
            >
              <Eye className="size-4" /> {story.views} {story.views === 1 ? 'view' : 'views'}
            </button>
          </>
        ) : (
          <>
            <div className="flex justify-between gap-1 px-1" role="group" aria-label="React">
              {STORY_REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  aria-label={`React ${emoji}`}
                  disabled={answer.isPending}
                  onClick={() => answer.mutate({ text: emoji, reaction: true })}
                  className="grid size-11 place-items-center rounded-full bg-white/10 text-2xl transition-transform hover:bg-white/20 active:scale-125"
                >
                  {emoji}
                </button>
              ))}
            </div>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                send();
              }}
            >
              <input
                aria-label="Reply to story"
                placeholder="Reply…"
                value={reply}
                maxLength={500}
                onChange={(e) => setReply(e.target.value)}
                onFocus={() => setTyping(true)}
                onBlur={() => setTyping(false)}
                className="min-w-0 flex-1 rounded-full border border-white/30 bg-black/40 px-4 py-2 text-base outline-none placeholder:text-white/60 focus:border-white"
              />
              <button
                type="submit"
                aria-label="Send reply"
                disabled={!reply.trim()}
                // Keeps the box focused until the click lands.
                onMouseDown={(e) => e.preventDefault()}
                className={cn(
                  'rounded-full bg-white p-2.5 text-black',
                  !reply.trim() && 'opacity-50',
                )}
              >
                <Send className="size-4" />
              </button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
