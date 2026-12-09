import type { ConversationDto, MessageDto } from '@zevora/contracts';
import { AlertCircle, RotateCw, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatTime, systemText } from '../format';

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

export function MessageBubble({
  message,
  conversation,
  meId,
  startsRun,
  endsRun,
}: BubbleProps & { message: MessageDto }) {
  const mine = message.senderId === meId;
  const sender = conversation.members.find((m) => m.user.id === message.senderId)?.user;
  const showName = !mine && conversation.type !== 'DIRECT' && startsRun;
  return (
    <div
      className={cn(
        'flex flex-col',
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
          'max-w-[82%] px-3.5 py-2 text-[15px] leading-snug break-words whitespace-pre-wrap shadow-sm sm:max-w-[70%]',
          mine
            ? 'bg-brand text-white shadow-brand-red/20'
            : 'bg-[var(--bubble-in)] text-foreground ring-1 ring-[var(--glass-edge)] backdrop-blur-md',
          'rounded-2xl',
          mine ? (endsRun ? 'rounded-br-md' : '') : endsRun ? 'rounded-bl-md' : '',
        )}
      >
        {message.deletedForEveryone ? (
          <em className="opacity-70">This message was deleted</em>
        ) : (
          message.body
        )}
        <time
          dateTime={message.createdAt}
          className={cn(
            'ml-2 inline-block translate-y-1 text-[10px]',
            mine ? 'text-white/70' : 'text-muted-foreground',
          )}
        >
          {formatTime(message.createdAt)}
        </time>
      </div>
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
