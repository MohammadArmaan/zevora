'use client';

import { useQueryClient } from '@tanstack/react-query';
import { RSVP_VALUES, type ContactCard, type MessageDto, type Poll } from '@zevora/contracts';
import { CalendarDays, MapPin, MessageCircle } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/api/errors';
import { cn } from '@/lib/utils';
import { respondToMessage } from '../actions';
import { useStartDirectChat } from '../api';
import { UserAvatar } from './user-avatar';

const tone = (mine: boolean) => (mine ? 'bg-white/15' : 'bg-primary/10');
const subtle = (mine: boolean) => (mine ? 'text-white/70' : 'text-muted-foreground');

export function ContactCardView({
  contact,
  mine,
  meId,
}: {
  contact: ContactCard;
  mine: boolean;
  meId: string;
}) {
  const router = useRouter();
  const start = useStartDirectChat();
  return (
    <div className={cn('flex w-64 max-w-full items-center gap-3 rounded-xl p-2.5', tone(mine))}>
      <UserAvatar name={contact.displayName} seed={contact.userId} url={null} size="default" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{contact.displayName}</p>
        {contact.username ? (
          <p className={cn('truncate text-xs', subtle(mine))}>@{contact.username}</p>
        ) : null}
      </div>
      {contact.userId !== meId ? (
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          className="rounded-full"
          aria-label={`Message ${contact.displayName}`}
          disabled={start.isPending}
          onClick={() =>
            start.mutate(contact.userId, {
              onSuccess: (conversation) => router.push(`/app/c/${conversation.id}`),
              onError: (error) => toast.error(errorMessage(error)),
            })
          }
        >
          <MessageCircle />
        </Button>
      ) : null}
    </div>
  );
}

function countOf(message: MessageDto, value: string) {
  return message.responses.find((r) => r.value === value)?.userIds ?? [];
}

export function PollCardView({
  message,
  poll,
  mine,
  meId,
}: {
  message: MessageDto;
  poll: Poll;
  mine: boolean;
  meId: string;
}) {
  const queryClient = useQueryClient();
  const myVotes = message.responses.filter((r) => r.userIds.includes(meId)).map((r) => r.value);
  const voters = new Set(message.responses.flatMap((r) => r.userIds)).size;

  const toggle = (id: string) => {
    const next = poll.multiple
      ? myVotes.includes(id)
        ? myVotes.filter((v) => v !== id)
        : [...myVotes, id]
      : myVotes.includes(id)
        ? []
        : [id];
    respondToMessage(queryClient, message, next).catch((e: unknown) =>
      toast.error(errorMessage(e)),
    );
  };

  return (
    <div className="w-72 max-w-full">
      <p className="mb-0.5 text-sm font-semibold">{poll.question}</p>
      <p className={cn('mb-2 text-xs', subtle(mine))}>
        {poll.multiple ? 'Select one or more' : 'Select one'}
      </p>
      <ul className="space-y-1.5">
        {poll.options.map((option) => {
          const votes = countOf(message, option.id).length;
          const chosen = myVotes.includes(option.id);
          const share = voters ? Math.round((votes / voters) * 100) : 0;
          return (
            <li key={option.id}>
              <button
                type="button"
                onClick={() => toggle(option.id)}
                aria-pressed={chosen}
                className={cn(
                  'relative w-full overflow-hidden rounded-lg px-3 py-2 text-left text-sm',
                  tone(mine),
                  chosen && 'ring-2 ring-current',
                )}
              >
                <span
                  className={cn(
                    'absolute inset-y-0 left-0 transition-[width]',
                    mine ? 'bg-white/20' : 'bg-primary/20',
                  )}
                  style={{ width: `${share}%` }}
                />
                <span className="relative flex items-center justify-between gap-3">
                  <span className="break-words">{option.text}</span>
                  <span className={cn('shrink-0 text-xs tabular-nums', subtle(mine))}>{votes}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className={cn('mt-1.5 text-xs', subtle(mine))}>
        {voters} {voters === 1 ? 'vote' : 'votes'}
      </p>
    </div>
  );
}

const RSVP_LABEL: Record<(typeof RSVP_VALUES)[number], string> = {
  GOING: 'Going',
  MAYBE: 'Maybe',
  NOT_GOING: "Can't go",
};

const eventDate = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
});

export function EventCardView({
  message,
  event,
  mine,
  meId,
}: {
  message: MessageDto;
  event: { title: string; description?: string; startsAt: string; place?: string };
  mine: boolean;
  meId: string;
}) {
  const queryClient = useQueryClient();
  const mineValue = RSVP_VALUES.find((v) => countOf(message, v).includes(meId));
  const answer = (value: (typeof RSVP_VALUES)[number]) =>
    respondToMessage(queryClient, message, mineValue === value ? [] : [value]).catch((e: unknown) =>
      toast.error(errorMessage(e)),
    );
  return (
    <div className="w-72 max-w-full">
      <div className={cn('rounded-xl p-3', tone(mine))}>
        <p className="flex items-start gap-2 text-sm font-semibold">
          <CalendarDays className="mt-0.5 size-4 shrink-0" />
          <span className="break-words">{event.title}</span>
        </p>
        <p className={cn('mt-1 text-xs', subtle(mine))}>
          {eventDate.format(new Date(event.startsAt))}
        </p>
        {event.place ? (
          <p className={cn('mt-0.5 flex items-center gap-1 text-xs', subtle(mine))}>
            <MapPin className="size-3" /> {event.place}
          </p>
        ) : null}
        {event.description ? <p className="mt-2 text-sm break-words">{event.description}</p> : null}
      </div>
      <div className="mt-1.5 grid grid-cols-3 gap-1.5">
        {RSVP_VALUES.map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={mineValue === value}
            onClick={() => void answer(value)}
            className={cn(
              'rounded-lg px-2 py-1.5 text-xs font-medium',
              tone(mine),
              mineValue === value && 'ring-2 ring-current',
            )}
          >
            {RSVP_LABEL[value]}
            <span className={cn('block tabular-nums', subtle(mine))}>
              {countOf(message, value).length}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
