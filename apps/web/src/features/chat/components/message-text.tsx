import type { ReactNode } from 'react';
import type { UserSummary } from '@zevora/contracts';
import { cn } from '@/lib/utils';

const MENTION = /(@[a-z0-9_.]{2,32})/gi;
/** ```fenced``` code; the optional language line is dropped. */
const FENCE = /```(?:[a-z0-9+#-]*\n)?([\s\S]*?)```/gi;

/**
 * Renders message text. `@username` is highlighted only when it names someone in the chat,
 * so ordinary "@" text (emails, handles elsewhere) is left alone. React escapes everything.
 */
export function MessageText({
  body,
  members,
  mine,
  handles = [],
}: {
  body: string;
  members: UserSummary[];
  mine: boolean;
  /** Bots in this chat. */
  handles?: string[];
}) {
  const usernames = new Set([
    'zevora',
    'zevoraai',
    ...handles,
    ...members.map((m) => m.username?.toLowerCase()).filter(Boolean),
  ]);
  const mentions = (text: string): ReactNode[] =>
    text.split(MENTION).map((part, i) =>
      i % 2 === 1 && usernames.has(part.slice(1).toLowerCase()) ? (
        <span
          key={i}
          className={cn('font-semibold', mine ? 'underline decoration-white/50' : 'text-primary')}
        >
          {part}
        </span>
      ) : (
        part
      ),
    );
  // Splitting on the fence leaves code at the odd positions.
  return (
    <>
      {body.split(FENCE).map((part, i) =>
        i % 2 === 1 ? (
          <pre
            key={i}
            className="scroll-slim my-1 overflow-x-auto rounded-lg bg-black/80 p-3 font-mono text-xs whitespace-pre text-white"
          >
            <code>{part.replace(/\n$/, '')}</code>
          </pre>
        ) : (
          <span key={i}>{mentions(part)}</span>
        ),
      )}
    </>
  );
}
