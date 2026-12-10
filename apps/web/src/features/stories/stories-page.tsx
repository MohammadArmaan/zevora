'use client';

import { STORY_BACKGROUNDS, STORY_FILTERS, type StoryGroup } from '@zevora/contracts';
import { Music, Plus } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useMe } from '@/features/auth/api';
import { UserAvatar } from '@/features/chat/components/user-avatar';
import { formatTime } from '@/features/chat/format';
import { cn } from '@/lib/utils';
import { useStories } from './api';
import { StoryComposer } from './story-composer';
import { StoryViewer } from './story-viewer';

const grid = 'grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4';

function StoryCard({ group, onOpen }: { group: StoryGroup; onOpen: () => void }) {
  const latest = group.stories.at(-1)!;
  const unseen = !group.mine && group.stories.some((s) => !s.seen);
  const name = group.mine ? 'Your story' : group.author.displayName;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${name}${unseen ? ', new' : ''}`}
      className="group relative aspect-[9/16] overflow-hidden rounded-3xl bg-neutral-900 text-left text-white shadow-lg transition-transform hover:-translate-y-1"
      style={
        latest.kind === 'TEXT' ? { background: STORY_BACKGROUNDS[latest.background] } : undefined
      }
    >
      {latest.kind === 'VIDEO' && latest.mediaUrl ? (
        <video
          src={latest.mediaUrl}
          muted
          playsInline
          preload="metadata"
          className="size-full object-cover"
          style={{ filter: STORY_FILTERS[latest.filter] }}
        />
      ) : latest.mediaUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={latest.mediaUrl}
          alt=""
          className="size-full object-cover transition-transform duration-500 group-hover:scale-105"
          style={{ filter: STORY_FILTERS[latest.filter] }}
        />
      ) : (
        <span className="grid size-full place-items-center p-4 text-center font-display text-lg font-bold break-words">
          {latest.caption.slice(0, 120)}
        </span>
      )}
      <span
        className={cn(
          'absolute top-3 left-3 rounded-full p-0.5',
          unseen ? 'bg-brand' : 'bg-white/50',
        )}
      >
        <UserAvatar
          name={group.author.displayName}
          seed={group.author.id}
          url={group.author.avatarUrl}
          size="sm"
        />
      </span>
      {latest.audioUrl || latest.trackId ? (
        <Music className="absolute top-4 right-4 size-4 drop-shadow" />
      ) : null}
      <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-3 pt-10">
        <span className="block truncate text-sm font-bold">{name}</span>
        <span className="block text-xs text-white/75">{formatTime(latest.createdAt)}</span>
      </span>
    </button>
  );
}

export function StoriesPage() {
  const me = useMe().data!;
  const stories = useStories();
  const [composing, setComposing] = useState(false);
  const [playing, setPlaying] = useState<{ groups: StoryGroup[]; start: number }>();
  const groups = stories.data?.items ?? [];

  return (
    <div className="mx-auto grid w-full max-w-4xl content-start gap-5 p-4 md:p-8">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-extrabold tracking-tight">Stories</h1>
          <p className="text-sm text-muted-foreground">Photos, videos and music for 24 hours.</p>
        </div>
        <Button variant="brand" onClick={() => setComposing(true)}>
          <Plus /> Add story
        </Button>
      </div>

      {stories.isPending ? (
        <div className={grid}>
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="aspect-[9/16] rounded-3xl" />
          ))}
        </div>
      ) : stories.isError ? (
        <p className="text-sm text-destructive">
          Stories could not be loaded.{' '}
          <button type="button" className="underline" onClick={() => void stories.refetch()}>
            Try again
          </button>
        </p>
      ) : (
        <div className={grid}>
          {!groups.some((g) => g.mine) ? (
            <button
              type="button"
              onClick={() => setComposing(true)}
              className="grid aspect-[9/16] place-items-center rounded-3xl border-2 border-dashed text-center text-sm font-semibold text-muted-foreground hover:border-primary hover:text-foreground"
            >
              <span className="grid justify-items-center gap-3">
                <UserAvatar
                  name={me.profile.displayName}
                  seed={me.id}
                  url={me.profile.avatarUrl}
                  size="lg"
                />
                Add to your story
              </span>
            </button>
          ) : null}
          {groups.map((group, i) => (
            <StoryCard
              key={group.author.id}
              group={group}
              onOpen={() => setPlaying({ groups, start: i })}
            />
          ))}
        </div>
      )}
      {!stories.isPending && !groups.some((g) => !g.mine) ? (
        <p className="text-sm text-muted-foreground">
          Stories from people you chat with will show up here.
        </p>
      ) : null}

      {composing ? <StoryComposer onClose={() => setComposing(false)} /> : null}
      {playing ? <StoryViewer {...playing} onClose={() => setPlaying(undefined)} /> : null}
    </div>
  );
}
