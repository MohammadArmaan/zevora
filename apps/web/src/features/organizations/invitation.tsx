'use client';

import type { OrganizationsOverview } from '@zevora/contracts';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { organizationsApi } from './api';
import { ConfirmPhraseDialog, LOCK_EFFECTS } from './confirm-dialog';
import { useChange } from './use-change';

/** One open invitation, with the same two-step join wherever it is shown. */
export function Invitation({
  invitation,
}: {
  invitation: OrganizationsOverview['invitations'][number];
}) {
  const change = useChange();
  const [joining, setJoining] = useState(false);
  const { id, organizationName, invitedBy, invitedByUsername } = invitation;

  return (
    <section className="glass grid gap-3 rounded-3xl p-5">
      <p className="text-sm">
        <span className="font-semibold">{invitedBy}</span>
        {invitedByUsername && (
          <span className="text-muted-foreground"> @{invitedByUsername}</span>
        )}{' '}
        invited you to join <span className="font-semibold">{organizationName}</span>.
      </p>
      <p className="text-xs text-muted-foreground">
        Join only if you know this person and this organisation.
      </p>
      <div className="flex gap-2">
        <Button size="sm" disabled={change.isPending} onClick={() => setJoining(true)}>
          Join
        </Button>
        <Button
          size="sm"
          variant="ghost"
          disabled={change.isPending}
          onClick={() => change.mutate(() => organizationsApi.decline(id))}
        >
          Decline
        </Button>
      </div>
      <ConfirmPhraseDialog
        open={joining}
        onOpenChange={setJoining}
        title={`Join ${organizationName}?`}
        warning="This locks your account to the organisation."
        effects={LOCK_EFFECTS}
        action="Join"
        pending={change.isPending}
        onConfirm={(confirmation) =>
          change.mutate(() => organizationsApi.accept(id, confirmation), {
            onSuccess: () => setJoining(false),
          })
        }
      />
    </section>
  );
}
