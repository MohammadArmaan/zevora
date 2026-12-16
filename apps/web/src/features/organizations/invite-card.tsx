'use client';

import { useQuery } from '@tanstack/react-query';
import type { MessageDto } from '@zevora/contracts';
import { organizationsApi, organizationsKey } from './api';
import { Invitation } from './invitation';

/** An invitation as it appears in the chat that only Zevora writes in. */
export function InviteCard({ message }: { message: MessageDto }) {
  const { data } = useQuery({
    queryKey: organizationsKey,
    queryFn: organizationsApi.overview,
  });
  const { organizationId, organizationName } = message.metadata;
  const open = data?.invitations.find((i) => i.organizationId === organizationId);
  const joined = data?.organizations.some((o) => o.id === organizationId);

  return (
    <div className="my-3 flex justify-center">
      <div className="w-full max-w-md">
        {open ? (
          <Invitation invitation={open} />
        ) : (
          <p className="glass rounded-3xl p-4 text-center text-sm text-muted-foreground">
            {joined
              ? `You joined ${String(organizationName)}.`
              : data
                ? `The invitation to ${String(organizationName)} is no longer open.`
                : `Invitation to ${String(organizationName)}`}
          </p>
        )}
      </div>
    </div>
  );
}
