import type { ReactNode } from 'react';
import type { UserSummary } from '@zevora/contracts';
import { cn } from '@/lib/utils';

const MENTION = /(@[a-z0-9_.]{2,32})/gi;

/**
 * Renders message text. `@username` is highlighted only when it names someone in the chat,
 * so ordinary "@" text (emails, handles elsewhere) is left alone. React escapes everything.
 */
export function MessageText({
  body,
  members,
  mine,
}: {
  body: string;
  members: UserSummary[];
  mine: boolean;
}) {
  const usernames = new Set(members.map((m) => m.username?.toLowerCase()).filter(Boolean));
  const parts: ReactNode[] = body.split(MENTION).map((part, i) =>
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
  return <>{parts}</>;
}
