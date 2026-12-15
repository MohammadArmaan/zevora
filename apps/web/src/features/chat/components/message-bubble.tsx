'use client';

import { OrderCard } from '@/features/shop/order-card';
import { StoryQuote } from './story-quote';
import { useQueryClient } from '@tanstack/react-query';
import {
  ASSISTANT_NAME,
  contactSchema,
  eventInputSchema,
  locationSchema,
  pollSchema,
  type ConversationDto,
  type Location,
  type MessageDto,
  orderReferenceSchema,
  storyReferenceSchema,
} from '@zevora/contracts';
import {
  AlertCircle,
  Ban,
  Check,
  CheckCheck,
  FileText,
  Forward,
  MapPin,
  Mic,
  RotateCw,
  X,
} from 'lucide-react';
import { useMe } from '@/features/auth/api';
import { reactToMessage } from '../actions';
import { cn } from '@/lib/utils';
import { formatBytes } from '../media';
import type { PendingMessage } from '@/stores/chat-store';
import { formatTime, previewText, systemText } from '../format';
import { MessageActions, type MessageActionHandlers } from './message-actions';
import { ContactCardView, EventCardView, PollCardView } from './rich-cards';
import {
  AudioPlayer,
  DocumentCard,
  LinkCard,
  LocationCard,
  MediaGrid,
  StickerImage,
} from './message-media';
import { MessageText } from './message-text';

export type ReceiptState = 'sent' | 'delivered' | 'read';

export interface BubbleProps {
  conversation: ConversationDto;
  meId: string;
  /** First bubble of a run from one sender: shows the name in groups and a larger corner radius. */
  startsRun: boolean;
  endsRun: boolean;
}

export function SystemChip({
  message,
  conversation,
  meId,
}: {
  message: MessageDto;
  conversation: ConversationDto;
  meId: string;
}) {
  return (
    <div className="my-3 flex justify-center">
      <span className="glass rounded-full px-3 py-1 text-xs font-medium text-muted-foreground">
        {systemText(message, conversation, meId)}
      </span>
    </div>
  );
}

/** Single tick = sent, double = delivered to their device, bright double = read. */
function Ticks({ state, bare }: { state: ReceiptState; bare?: boolean }) {
  const Icon = state === 'sent' ? Check : CheckCheck;
  return (
    <Icon
      aria-label={state}
      className={cn(
        'ml-1 inline size-3.5 translate-y-0.5',
        state === 'read' ? 'text-white' : 'text-white/55',
        // Stickers sit on the chat background, not on a coloured bubble.
        bare && (state === 'read' ? 'text-primary' : 'text-muted-foreground'),
      )}
    />
  );
}

function QuotedReply({
  message,
  conversation,
  meId,
  mine,
  onJump,
}: {
  message: MessageDto;
  conversation: ConversationDto;
  meId: string;
  mine: boolean;
  onJump: (id: string) => void;
}) {
  const reply = message.replyTo;
  if (!reply) return null;
  const author =
    reply.senderId === meId
      ? 'You'
      : // Only the assistant writes quotable messages without a sender.
        reply.senderId === null
        ? ASSISTANT_NAME
        : (conversation.members.find((m) => m.user.id === reply.senderId)?.user.displayName ??
          'Someone');
  return (
    <button
      type="button"
      onClick={() => onJump(reply.id)}
      className={cn(
        'mb-1.5 block w-full rounded-lg border-l-4 px-2.5 py-1.5 text-left text-[13px]',
        mine ? 'border-white/70 bg-white/15' : 'border-primary bg-primary/10',
      )}
    >
      <span
        className={cn('block truncate text-xs font-semibold', mine ? 'text-white' : 'text-primary')}
      >
        {author}
      </span>
      <span className={cn('line-clamp-2', mine ? 'text-white/85' : 'text-muted-foreground')}>
        {reply.deletedForEveryone ? 'This message was deleted' : previewText(reply) || 'Message'}
      </span>
    </button>
  );
}

function locationOf(message: MessageDto): Location | null {
  const parsed = locationSchema.safeParse(message.metadata.location);
  return parsed.success ? parsed.data : null;
}

/** The files, map and text of a message. Shared shape between sent and pending would be nicer, but pending bubbles hold local blobs. */
function MessageContent({
  message,
  conversation,
  mine,
  meId,
}: {
  message: MessageDto;
  conversation: ConversationDto;
  mine: boolean;
  meId: string;
}) {
  const visual = message.attachments.filter((a) => a.kind === 'IMAGE' || a.kind === 'VIDEO');
  const documents = message.attachments.filter((a) => a.kind === 'DOCUMENT');
  const audio = message.attachments.filter((a) => a.kind === 'AUDIO');
  const location = message.type === 'LOCATION' ? locationOf(message) : null;
  const showPreviews = useMe().data?.profile.preferences.linkPreviews ?? true;
  const caption = message.body?.trim();
  const contact =
    message.type === 'CONTACT' ? contactSchema.safeParse(message.metadata.contact) : null;
  const poll = message.type === 'POLL' ? pollSchema.safeParse(message.metadata.poll) : null;
  const event =
    message.type === 'EVENT' ? eventInputSchema.safeParse(message.metadata.calendarEvent) : null;
  if (message.type === 'STICKER') {
    const sticker = message.attachments[0];
    return sticker ? <StickerImage attachment={sticker} /> : null;
  }
  return (
    <>
      {contact?.success ? (
        <div className="mb-1">
          <ContactCardView contact={contact.data} mine={mine} meId={meId} />
        </div>
      ) : null}
      {poll?.success ? (
        <PollCardView message={message} poll={poll.data} mine={mine} meId={meId} />
      ) : null}
      {event?.success ? (
        <EventCardView message={message} event={event.data} mine={mine} meId={meId} />
      ) : null}
      {visual.length ? (
        <div className={cn(caption ? 'mb-1.5' : 'mb-0.5')}>
          <MediaGrid items={visual} />
        </div>
      ) : null}
      {documents.map((a) => (
        <div key={a.id} className="mb-1">
          <DocumentCard attachment={a} mine={mine} />
        </div>
      ))}
      {audio.map((a) => (
        <div key={a.id} className="mb-1 py-0.5">
          <AudioPlayer attachment={a} mine={mine} voice={message.type === 'VOICE_NOTE'} />
        </div>
      ))}
      {location ? (
        <div className="mb-1">
          <LocationCard location={location} mine={mine} />
        </div>
      ) : null}
      {caption || message.type === 'TEXT' ? (
        <MessageText
          body={message.body ?? ''}
          members={conversation.members.map((m) => m.user)}
          handles={conversation.bots.map((b) => b.handle)}
          mine={mine}
        />
      ) : null}
      {message.linkPreview && showPreviews ? (
        <LinkCard preview={message.linkPreview} mine={mine} />
      ) : null}
    </>
  );
}

export function MessageBubble({
  message,
  conversation,
  meId,
  startsRun,
  endsRun,
  receipt,
  handlers,
  onJump,
}: BubbleProps & {
  message: MessageDto;
  receipt: ReceiptState;
  handlers: MessageActionHandlers;
  onJump: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const mine = message.senderId === meId;
  const sender = conversation.members.find((m) => m.user.id === message.senderId)?.user;
  const assistant = message.metadata.ai === true;
  const bot = message.metadata.bot as { name: string; emoji: string } | undefined;
  const showName = !mine && (assistant || (conversation.type !== 'DIRECT' && startsRun));
  const deleted = message.deletedForEveryone;
  const bare = message.type === 'STICKER' && !deleted;
  const story = storyReferenceSchema.safeParse(message.metadata.story);
  const order = orderReferenceSchema.safeParse(message.metadata.order);

  return (
    <div
      data-message-id={message.id}
      className={cn(
        'group/msg flex flex-col',
        mine ? 'items-end' : 'items-start',
        startsRun ? 'mt-3' : 'mt-0.5',
      )}
    >
      {message.metadata.auto === true && !deleted ? (
        <span className="mb-0.5 px-3 text-xs font-semibold text-muted-foreground">
          🤖 Auto-reply
        </span>
      ) : null}
      {showName ? (
        <span className="mb-0.5 px-3 text-xs font-semibold text-primary">
          {bot
            ? `${bot.emoji} ${bot.name} · bot`
            : assistant
              ? `✨ ${ASSISTANT_NAME}`
              : (sender?.displayName ?? 'Someone')}
        </span>
      ) : null}
      <div
        className={cn(
          'flex max-w-[88%] items-end gap-1 sm:max-w-[75%]',
          mine && 'flex-row-reverse',
        )}
      >
        <div
          className={cn(
            'min-w-0 rounded-2xl px-[var(--bubble-px,0.875rem)] py-[var(--bubble-py,0.5rem)] text-[15px] leading-snug break-words whitespace-pre-wrap shadow-sm',
            mine
              ? 'bg-brand text-white shadow-brand-b/20'
              : 'bg-[var(--bubble-in)] text-foreground ring-1 ring-[var(--glass-edge)] backdrop-blur-md',
            mine ? (endsRun ? 'rounded-br-md' : '') : endsRun ? 'rounded-bl-md' : '',
            deleted && 'opacity-80',
            bare && 'bg-none bg-transparent p-0 text-foreground shadow-none ring-0',
          )}
        >
          {message.forwarded && !deleted ? (
            <span
              className={cn(
                'mb-1 flex items-center gap-1 text-xs italic',
                mine ? 'text-white/75' : 'text-muted-foreground',
              )}
            >
              <Forward className="size-3" /> Forwarded
            </span>
          ) : null}
          {!deleted && story.success ? <StoryQuote story={story.data} mine={mine} /> : null}
          {!deleted ? (
            <QuotedReply
              message={message}
              conversation={conversation}
              meId={meId}
              mine={mine}
              onJump={onJump}
            />
          ) : null}
          {deleted ? (
            <span className="inline-flex items-center gap-1.5 italic opacity-80">
              <Ban className="size-3.5" /> This message was deleted
            </span>
          ) : story.success && story.data.reaction ? (
            <span className="text-4xl leading-tight">{message.body}</span>
          ) : (
            <MessageContent message={message} conversation={conversation} mine={mine} meId={meId} />
          )}
          {!deleted && order.success ? <OrderCard order={order.data} /> : null}
          <span
            className={cn(
              'ml-2 inline-block translate-y-1 text-[10px] whitespace-nowrap',
              mine && !bare ? 'text-white/70' : 'text-muted-foreground',
            )}
          >
            {message.editedAt && !deleted ? 'edited · ' : ''}
            <time dateTime={message.createdAt}>{formatTime(message.createdAt)}</time>
            {mine ? <Ticks state={receipt} bare={bare} /> : null}
          </span>
        </div>
        {!deleted ? (
          <MessageActions
            message={message}
            mine={mine}
            meId={meId}
            assistantRemovable={
              conversation.type === 'DIRECT' ||
              conversation.members.find((m) => m.user.id === meId)?.role !== 'MEMBER'
            }
            handlers={handlers}
          />
        ) : null}
      </div>

      {message.reactions.length > 0 && !deleted ? (
        <div
          className={cn(
            '-mt-1.5 flex flex-wrap gap-1 px-2',
            mine ? 'justify-end' : 'justify-start',
          )}
        >
          {message.reactions.map(({ emoji, userIds }) => {
            const reacted = userIds.includes(meId);
            return (
              <button
                key={emoji}
                onClick={() => void reactToMessage(queryClient, message, reacted ? null : emoji)}
                aria-label={`${emoji} ${userIds.length}${reacted ? ', your reaction' : ''}`}
                aria-pressed={reacted}
                className={cn(
                  'glass-strong flex items-center gap-1 rounded-full px-2 py-0.5 text-xs shadow-sm transition-transform hover:scale-105',
                  reacted && 'ring-2 ring-primary/60',
                )}
              >
                <span className="text-sm">{emoji}</span>
                {userIds.length > 1 ? (
                  <span className="font-semibold">{userIds.length}</span>
                ) : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export function PendingBubble({
  pending,
  startsRun,
  onRetry,
  onDiscard,
}: {
  pending: PendingMessage;
  startsRun: boolean;
  onRetry: () => void;
  onDiscard: () => void;
}) {
  const { body, createdAt, status, files = [], location } = pending;
  const visual = files.filter((f) => f.previewUrl);
  const others = files.filter((f) => !f.previewUrl);
  return (
    <div className={cn('flex flex-col items-end', startsRun ? 'mt-3' : 'mt-0.5')}>
      <div
        className={cn(
          'max-w-[82%] rounded-2xl rounded-br-md bg-brand px-3.5 py-2 text-[15px] leading-snug break-words whitespace-pre-wrap text-white sm:max-w-[70%]',
          status === 'sending' && 'opacity-70',
          status === 'failed' && 'ring-2 ring-destructive',
        )}
      >
        {visual.length ? (
          <div
            className={cn(
              'mb-1.5 grid w-80 max-w-full gap-0.5 overflow-hidden rounded-xl',
              visual.length > 1 && 'grid-cols-2',
            )}
          >
            {visual.slice(0, 4).map((f) =>
              f.kind === 'VIDEO' ? (
                <video
                  key={f.key}
                  src={f.previewUrl!}
                  muted
                  className={cn('w-full object-cover', visual.length > 1 && 'aspect-square')}
                />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  key={f.key}
                  src={f.previewUrl!}
                  alt=""
                  className={cn('w-full object-cover', visual.length > 1 && 'aspect-square')}
                />
              ),
            )}
          </div>
        ) : null}
        {others.map((f) => (
          <div
            key={f.key}
            className="mb-1 flex items-center gap-2 rounded-lg bg-white/15 p-2 text-sm"
          >
            {f.kind === 'AUDIO' ? <Mic className="size-4" /> : <FileText className="size-4" />}
            <span className="truncate">{f.voice ? 'Voice message' : f.file.name}</span>
            <span className="ml-auto text-xs text-white/70">{formatBytes(f.file.size)}</span>
          </div>
        ))}
        {location ? (
          <div className="mb-1 flex items-center gap-2 rounded-lg bg-white/15 p-2 text-sm">
            <MapPin className="size-4" /> Location
          </div>
        ) : null}
        {pending.rich ? (
          <span className="mb-1 block text-sm">
            {pending.type === 'POLL'
              ? `📊 ${pending.rich.poll?.question ?? ''}`
              : pending.type === 'EVENT'
                ? `📅 ${pending.rich.calendarEvent?.title ?? ''}`
                : '👤 Contact'}
          </span>
        ) : null}
        {body}
        <time
          dateTime={createdAt}
          className="ml-2 inline-block translate-y-1 text-[10px] text-white/70"
        >
          {status === 'sending'
            ? files.length
              ? 'Uploading…'
              : 'Sending…'
            : formatTime(createdAt)}
        </time>
      </div>
      {status === 'failed' ? (
        <div className="mt-1 flex items-center gap-2 text-xs text-destructive" role="alert">
          <AlertCircle className="size-3.5" /> Not sent
          <button
            onClick={onRetry}
            className="inline-flex items-center gap-1 font-semibold underline-offset-4 hover:underline"
          >
            <RotateCw className="size-3" /> Retry
          </button>
          <button
            onClick={onDiscard}
            aria-label="Discard message"
            className="text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
