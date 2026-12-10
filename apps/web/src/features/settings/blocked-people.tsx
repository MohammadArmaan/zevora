'use client';

import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { UserAvatar } from '@/features/chat/components/user-avatar';
import { safetyApi, useBlocked, useRefreshPeople } from '@/features/chat/safety';
import { errorMessage } from '@/lib/api/errors';

export function BlockedPeople() {
  const blocked = useBlocked();
  const refresh = useRefreshPeople();
  return (
    <section className="grid gap-3 border-t pt-6">
      <h2 className="font-medium">Blocked people</h2>
      {blocked.isPending ? (
        <Skeleton className="h-12 rounded-2xl" />
      ) : blocked.isError ? (
        <p className="text-sm text-muted-foreground">Couldn’t load your blocked list.</p>
      ) : blocked.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nobody. You can block someone from their contact info.
        </p>
      ) : (
        <ul className="divide-y rounded-2xl border">
          {blocked.data.map((person) => (
            <li key={person.id} className="flex items-center gap-3 p-3">
              <UserAvatar name={person.displayName} seed={person.id} url={person.avatarUrl} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{person.displayName}</span>
                {person.username ? (
                  <span className="block truncate text-xs text-muted-foreground">
                    @{person.username}
                  </span>
                ) : null}
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  void safetyApi
                    .unblock(person.id)
                    .then(refresh)
                    .catch((error: unknown) => toast.error(errorMessage(error)));
                }}
              >
                Unblock
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
