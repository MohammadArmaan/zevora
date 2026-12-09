'use client';

import { useQueryClient } from '@tanstack/react-query';
import type { ConversationDto, MessageDto } from '@zevora/contracts';
import { AlertCircle, Ban, Check, CheckCheck, Forward, RotateCw, X } from 'lucide-react';
import { reactToMessage } from '../actions';
import { cn } from '@/lib/utils';
import { formatTime, systemText } from '../format';
import { MessageActions, type MessageActionHandlers } from './message-actions';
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
function Ticks({ state }: { state: ReceiptState }) {
  const Icon = state === 'sent' ? Check : CheckCheck;
  return (
    <Icon
      aria-label={state}
      className={cn(
        'ml-1 inline size-3.5 translate-y-0.5',
        state === 'read' ? 'text-white' : 'text-white/55',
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
        {reply.deletedForEveryone ? 'This message was deleted' : (reply.body ?? 'Message')}
      </span>
    </button>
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
  const showName = !mine && conversation.type !== 'DIRECT' && startsRun;
  const deleted = message.deletedForEveryone;

  return (
    <div
      data-message-id={message.id}
      className={cn(
        'group/msg flex flex-col',
        mine ? 'items-end' : 'items-start',
        startsRun ? 'mt-3' : 'mt-0.5',
      )}
    >
      {showName ? (
        <span className="mb-0.5 px-3 text-xs font-semibold text-primary">
          {sender?.displayName ?? 'Someone'}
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
            'min-w-0 rounded-2xl px-3.5 py-2 text-[15px] leading-snug break-words whitespace-pre-wrap shadow-sm',
            mine
              ? 'bg-brand text-white shadow-brand-b/20'
              : 'bg-[var(--bubble-in)] text-foreground ring-1 ring-[var(--glass-edge)] backdrop-blur-md',
            mine ? (endsRun ? 'rounded-br-md' : '') : endsRun ? 'rounded-bl-md' : '',
            deleted && 'opacity-80',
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
          ) : (
            <MessageText
              body={message.body ?? ''}
              members={conversation.members.map((m) => m.user)}
              mine={mine}
            />
          )}
          <span
            className={cn(
              'ml-2 inline-block translate-y-1 text-[10px] whitespace-nowrap',
              mine ? 'text-white/70' : 'text-muted-foreground',
            )}
          >
            {message.editedAt && !deleted ? 'edited · ' : ''}
            <time dateTime={message.createdAt}>{formatTime(message.createdAt)}</time>
            {mine ? <Ticks state={receipt} /> : null}
          </span>
        </div>
        {!deleted ? (
          <MessageActions message={message} mine={mine} meId={meId} handlers={handlers} />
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
  body,
  createdAt,
  status,
  startsRun,
  onRetry,
  onDiscard,
}: {
  body: string;
  createdAt: string;
  status: 'sending' | 'failed';
  startsRun: boolean;
  onRetry: () => void;
  onDiscard: () => void;
}) {
  return (
    <div className={cn('flex flex-col items-end', startsRun ? 'mt-3' : 'mt-0.5')}>
      <div
        className={cn(
          'max-w-[82%] rounded-2xl rounded-br-md bg-brand px-3.5 py-2 text-[15px] leading-snug break-words whitespace-pre-wrap text-white sm:max-w-[70%]',
          status === 'sending' && 'opacity-70',
          status === 'failed' && 'ring-2 ring-destructive',
        )}
      >
        {body}
        <time
          dateTime={createdAt}
          className="ml-2 inline-block translate-y-1 text-[10px] text-white/70"
        >
          {status === 'sending' ? 'Sending…' : formatTime(createdAt)}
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
