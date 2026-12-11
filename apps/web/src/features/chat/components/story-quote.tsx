'use client';

import { STORY_BACKGROUNDS, STORY_FILTERS, type StoryReference } from '@zevora/contracts';
import { useStories } from '@/features/stories/api';
import { cn } from '@/lib/utils';

/** What a reply or reaction was about: the story itself while it lasts, then just a note. */
export function StoryQuote({ story, mine }: { story: StoryReference; mine: boolean }) {
  const live = useStories()
    .data?.items.flatMap((group) => group.stories)
    .find((s) => s.id === story.id);
  const verb = story.reaction ? 'reacted to' : 'replied to';
  // These only travel in direct chats, so the story is always the other person's.
  const label = mine ? `You ${verb} their story` : `${verb.replace('r', 'R')} your story`;

  return (
    <div
      className={cn(
        'mb-1.5 flex items-center gap-2 rounded-xl border-l-4 p-2',
        mine ? 'border-white/60 bg-white/15' : 'border-primary bg-primary/10',
      )}
    >
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold">{label}</p>
        <p className="truncate text-xs opacity-80">
          {story.preview || (live ? '' : 'No longer available')}
        </p>
      </div>
      {live?.mediaUrl && live.kind === 'PHOTO' ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={live.mediaUrl}
          alt=""
          className="h-14 w-10 shrink-0 rounded-md object-cover"
          style={{ filter: STORY_FILTERS[live.filter] }}
        />
      ) : live?.mediaUrl ? (
        <video src={live.mediaUrl} muted className="h-14 w-10 shrink-0 rounded-md object-cover" />
      ) : live ? (
        <span
          className="h-14 w-10 shrink-0 rounded-md"
          style={{ background: STORY_BACKGROUNDS[live.background] }}
        />
      ) : null}
    </div>
  );
}
