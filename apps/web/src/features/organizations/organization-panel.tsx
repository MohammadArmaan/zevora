'use client';

import { useQuery } from '@tanstack/react-query';
import type { OrganizationDto, OrganizationMemberDto } from '@zevora/contracts';
import { Loader2, MoreVertical } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { useMe } from '@/features/auth/api';
import { errorMessage } from '@/lib/api/errors';
import { organizationsApi, organizationsKey } from './api';
import { ConfirmPhraseDialog, LOCK_EFFECTS } from './confirm-dialog';
import { Invitation } from './invitation';
import { TeamSpace } from './team-space';
import { useChange } from './use-change';

/** One field and a button, emptied once it has worked. */
function Field({
  id,
  label,
  placeholder,
  action,
  maxLength,
  pending,
  onSubmit,
}: {
  id: string;
  label: string;
  placeholder: string;
  action: string;
  maxLength: number;
  pending: boolean;
  onSubmit: (value: string, done: () => void) => void;
}) {
  const [value, setValue] = useState('');
  return (
    <form
      className="grid gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim()) onSubmit(value.trim(), () => setValue(''));
      }}
    >
      <Label htmlFor={id}>{label}</Label>
      <div className="flex gap-2">
        <Input
          id={id}
          value={value}
          placeholder={placeholder}
          maxLength={maxLength}
          onChange={(e) => setValue(e.target.value)}
        />
        <Button type="submit" disabled={pending || !value.trim()}>
          {pending && <Loader2 className="animate-spin" />}
          {action}
        </Button>
      </div>
    </form>
  );
}

export function OrganizationPanel() {
  const change = useChange();
  /** The name typed, waiting for the second confirmation. */
  const [creating, setCreating] = useState<string>();
  const { data, error } = useQuery({
    queryKey: organizationsKey,
    queryFn: organizationsApi.overview,
  });

  if (error) {
    return (
      <Alert variant="destructive">
        <AlertDescription>{errorMessage(error)}</AlertDescription>
      </Alert>
    );
  }
  if (!data) return <Skeleton className="h-48 rounded-3xl" />;
  const empty = !data.organizations.length && !data.invitations.length && !data.canCreate;

  return (
    <div className="grid gap-6">
      {data.invitations.map((invitation) => (
        <Invitation key={invitation.id} invitation={invitation} />
      ))}

      {data.organizations.map((organization) => (
        <Organization key={organization.id} organization={organization} />
      ))}

      {data.canCreate && (
        <section className="glass grid gap-3 rounded-3xl p-5">
          <p className="text-sm text-muted-foreground">
            Your Enterprise plan covers a team. Name it, then add people.
          </p>
          <Field
            id="organization-name"
            label="Organisation name"
            placeholder="Acme Labs"
            action="Create"
            maxLength={60}
            pending={change.isPending}
            onSubmit={setCreating}
          />
          <ConfirmPhraseDialog
            open={creating !== undefined}
            onOpenChange={(open) => {
              if (!open) setCreating(undefined);
            }}
            title={`Create ${creating ?? ''}?`}
            warning="As its owner, your account is locked to the organisation too."
            effects={LOCK_EFFECTS}
            action="Create"
            pending={change.isPending}
            onConfirm={(confirmation) =>
              change.mutate(() => organizationsApi.create(creating!, confirmation), {
                onSuccess: () => setCreating(undefined),
              })
            }
          />
        </section>
      )}

      {empty && (
        <section className="glass grid justify-items-start gap-3 rounded-3xl p-5">
          <p className="text-sm text-muted-foreground">
            You are not in an organisation. Ask an admin to invite you, or start one with the
            Enterprise plan.
          </p>
          <Button asChild size="sm">
            <Link href="/app/settings/billing">See plans</Link>
          </Button>
        </section>
      )}
    </div>
  );
}

function Organization({ organization }: { organization: OrganizationDto }) {
  const change = useChange();
  const me = useMe().data?.id;
  const [deleting, setDeleting] = useState(false);
  const { id, role, members, invites } = organization;
  const manages = role !== 'member';

  return (
    <section className="glass grid gap-4 rounded-3xl p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">{organization.name}</h2>
          <p className="text-sm text-muted-foreground">
            {members.length} of {organization.seats} people
          </p>
        </div>
        {role !== 'owner' && me && (
          <Button
            variant="ghost"
            size="sm"
            disabled={change.isPending}
            onClick={() => {
              if (window.confirm(`Leave ${organization.name}?`)) {
                change.mutate(() => organizationsApi.remove(id, me));
              }
            }}
          >
            Leave
          </Button>
        )}
      </div>

      {!organization.active && (
        <Alert>
          <AlertDescription>
            The Enterprise plan for this organisation has ended. Nobody can be added until it is
            renewed.
          </AlertDescription>
        </Alert>
      )}

      <TeamSpace organization={organization} />

      <h3 className="font-semibold">People</h3>
      {manages && organization.active && (
        <Field
          id={`invite-${id}`}
          label="Add someone by email or username"
          placeholder="name@company.com or @username"
          action="Invite"
          maxLength={254}
          pending={change.isPending}
          onSubmit={(person, done) =>
            change.mutate(() => organizationsApi.invite(id, person), {
              onSuccess: () => {
                done();
                toast.success('Invitation sent');
              },
            })
          }
        />
      )}

      <ul className="divide-y divide-border">
        {members.map((member) => (
          <Member key={member.userId} organization={organization} member={member} me={me} />
        ))}
        {invites.map((invite) => (
          <li key={invite.id} className="flex items-center justify-between gap-3 py-3 text-sm">
            <span className="min-w-0 truncate text-muted-foreground">{invite.invitedAs}</span>
            <span className="flex items-center gap-2">
              <Badge variant="secondary">Invited</Badge>
              <Button
                variant="ghost"
                size="sm"
                disabled={change.isPending}
                onClick={() => change.mutate(() => organizationsApi.cancelInvite(id, invite.id))}
              >
                Cancel
              </Button>
            </span>
          </li>
        ))}
      </ul>

      {role === 'owner' && (
        <>
          <Button
            variant="ghost"
            size="sm"
            className="justify-self-start text-destructive"
            onClick={() => setDeleting(true)}
          >
            Delete organisation
          </Button>
          <ConfirmPhraseDialog
            open={deleting}
            onOpenChange={setDeleting}
            title={`Delete ${organization.name}?`}
            warning="Everyone leaves it and goes back to normal Zevora. This cannot be undone."
            action="Delete"
            pending={change.isPending}
            onConfirm={(confirmation) =>
              change.mutate(() => organizationsApi.destroy(id, confirmation), {
                onSuccess: () => setDeleting(false),
              })
            }
          />
        </>
      )}
    </section>
  );
}

function Member({
  organization,
  member,
  me,
}: {
  organization: OrganizationDto;
  member: OrganizationMemberDto;
  me: string | undefined;
}) {
  const change = useChange();
  const { id, role } = organization;
  const removable =
    member.userId !== me &&
    member.role !== 'owner' &&
    (role === 'owner' || (role === 'admin' && member.role === 'member'));

  return (
    <li className="flex items-center justify-between gap-3 py-3 text-sm">
      <span className="min-w-0 truncate">
        {member.displayName}
        {member.username && <span className="text-muted-foreground"> @{member.username}</span>}
      </span>
      <span className="flex items-center gap-2">
        {member.role !== 'member' && (
          <Badge variant="secondary" className="capitalize">
            {member.role}
          </Badge>
        )}
        {removable && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={`Manage ${member.displayName}`}>
                <MoreVertical />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {role === 'owner' && (
                <DropdownMenuItem
                  onSelect={() =>
                    change.mutate(() =>
                      organizationsApi.setRole(
                        id,
                        member.userId,
                        member.role === 'admin' ? 'member' : 'admin',
                      ),
                    )
                  }
                >
                  {member.role === 'admin' ? 'Make a member' : 'Make an admin'}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                onSelect={() => {
                  if (window.confirm(`Remove ${member.displayName} from ${organization.name}?`)) {
                    change.mutate(() => organizationsApi.remove(id, member.userId));
                  }
                }}
              >
                Remove
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </span>
    </li>
  );
}
