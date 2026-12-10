'use client';

import { GROUP_DESCRIPTION_MAX, type ConversationDto, type UserSummary } from '@zevora/contracts';
import { LogOut, MoreVertical, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useMe } from '@/features/auth/api';
import { errorMessage } from '@/lib/api/errors';
import { titleOf } from '../format';
import { groupsApi } from '../groups';
import { usePersonSearch } from '../use-person-search';
import { UserAvatar } from './user-avatar';

type Member = ConversationDto['members'][number];

const PERMISSIONS = [
  ['onlyAdminsSend', 'Only admins can send messages', 'Everyone else can read.'],
  ['onlyAdminsEditInfo', 'Only admins can edit group info', 'Name and description.'],
  ['onlyAdminsAdd', 'Only admins can add people', ''],
] as const;

// Changes come back to everyone over the socket, so nothing here updates the cache itself.
const attempt = (work: Promise<unknown>) =>
  work.then(
    () => true,
    (error: unknown) => {
      toast.error(errorMessage(error));
      return false;
    },
  );

/** WhatsApp-style group page: details, people, admins, permissions and leaving. */
export function GroupInfo({ conversation }: { conversation: ConversationDto }) {
  const meId = useMe().data?.id;
  const myRole = conversation.members.find((m) => m.user.id === meId)?.role;
  const admin = !!myRole && myRole !== 'MEMBER';
  const settings = conversation.groupSettings;
  const canEdit = admin || !settings.onlyAdminsEditInfo;
  const canAdd = admin || !settings.onlyAdminsAdd;

  return (
    <div className="grid gap-5">
      {canEdit ? (
        // Re-keyed so someone else's change replaces what the form shows.
        <Details
          key={`${conversation.title}|${conversation.description}`}
          conversation={conversation}
        />
      ) : (
        <div>
          <h3 className="font-display text-xl font-bold">{titleOf(conversation)}</h3>
          {conversation.description ? (
            <p className="mt-1 text-sm text-muted-foreground">{conversation.description}</p>
          ) : null}
        </div>
      )}

      <section className="grid gap-2">
        <h4 className="text-sm font-semibold">{conversation.members.length} members</h4>
        {canAdd ? <AddPeople conversation={conversation} /> : null}
        <ul className="max-h-64 space-y-1 overflow-y-auto" aria-label="Members">
          {conversation.members.map((member) => (
            <MemberRow
              key={member.user.id}
              conversationId={conversation.id}
              member={member}
              manageable={admin && member.user.id !== meId && member.role !== 'OWNER'}
              you={member.user.id === meId}
            />
          ))}
        </ul>
      </section>

      {admin ? (
        <section className="grid gap-3">
          <h4 className="text-sm font-semibold">Group permissions</h4>
          {PERMISSIONS.map(([key, label, hint]) => (
            <label key={key} className="flex items-center gap-3 text-sm">
              <span className="min-w-0 flex-1">
                <span className="block">{label}</span>
                {hint ? <span className="block text-xs text-muted-foreground">{hint}</span> : null}
              </span>
              <Switch
                checked={settings[key]}
                onCheckedChange={(value) =>
                  void attempt(groupsApi.update(conversation.id, { [key]: value }))
                }
              />
            </label>
          ))}
        </section>
      ) : null}

      {meId ? (
        <Button
          variant="ghost"
          className="justify-self-start px-2 text-destructive"
          onClick={() => {
            if (!window.confirm(`Leave ${titleOf(conversation)}?`)) return;
            void attempt(groupsApi.removeMember(conversation.id, meId));
          }}
        >
          <LogOut /> Leave group
        </Button>
      ) : null}
    </div>
  );
}

function Details({ conversation }: { conversation: ConversationDto }) {
  const [title, setTitle] = useState(conversation.title ?? '');
  const [description, setDescription] = useState(conversation.description ?? '');
  const [saving, setSaving] = useState(false);
  const changed =
    title.trim() !== (conversation.title ?? '') ||
    description.trim() !== (conversation.description ?? '');
  return (
    <form
      className="grid gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        setSaving(true);
        void attempt(groupsApi.update(conversation.id, { title, description })).then((ok) => {
          setSaving(false);
          if (ok) toast.success('Group updated');
        });
      }}
    >
      <Label htmlFor="group-title">Group name</Label>
      <Input
        id="group-title"
        value={title}
        maxLength={80}
        onChange={(e) => setTitle(e.target.value)}
      />
      <Label htmlFor="group-description">Description</Label>
      <Textarea
        id="group-description"
        value={description}
        maxLength={GROUP_DESCRIPTION_MAX}
        rows={2}
        placeholder="What is this group for?"
        onChange={(e) => setDescription(e.target.value)}
      />
      {changed ? (
        <Button
          type="submit"
          variant="brand"
          size="sm"
          className="justify-self-end"
          disabled={saving || !title.trim()}
        >
          Save
        </Button>
      ) : null}
    </form>
  );
}

function AddPeople({ conversation }: { conversation: ConversationDto }) {
  const search = usePersonSearch();
  const found: UserSummary | null = search.result;
  const present = !!found && conversation.members.some((m) => m.user.id === found.id);
  return (
    <div className="grid gap-2">
      <Input
        value={search.query}
        onChange={(e) => search.setQuery(e.target.value)}
        placeholder="Add people by @username"
        aria-label="Add people by username"
        autoCapitalize="none"
        autoCorrect="off"
      />
      {found ? (
        <div className="flex items-center gap-3 text-sm">
          <UserAvatar name={found.displayName} seed={found.id} url={found.avatarUrl} size="sm" />
          <span className="min-w-0 truncate font-medium">{found.displayName}</span>
          <Button
            size="sm"
            variant="brand"
            className="ml-auto"
            disabled={present}
            onClick={() =>
              void attempt(groupsApi.addMembers(conversation.id, [found.id])).then(
                (ok) => ok && search.clear(),
              )
            }
          >
            <UserPlus /> {present ? 'Already here' : 'Add'}
          </Button>
        </div>
      ) : search.state === 'notFound' ? (
        <p className="text-xs text-muted-foreground">No one with that exact username.</p>
      ) : null}
    </div>
  );
}

function MemberRow({
  conversationId,
  member,
  manageable,
  you,
}: {
  conversationId: string;
  member: Member;
  manageable: boolean;
  you: boolean;
}) {
  const { user, role } = member;
  return (
    <li className="flex items-center gap-3 rounded-xl px-2 py-1.5">
      <UserAvatar name={user.displayName} seed={user.id} url={user.avatarUrl} size="sm" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">
          {you ? 'You' : user.displayName}
        </span>
        <span className="block truncate text-xs text-muted-foreground">
          {user.motto ?? (user.username ? `@${user.username}` : '')}
        </span>
      </span>
      {role !== 'MEMBER' ? (
        <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
          {role === 'OWNER' ? 'Owner' : 'Admin'}
        </span>
      ) : null}
      {manageable ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="ghost" aria-label={`Manage ${user.displayName}`}>
              <MoreVertical />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              onSelect={() =>
                void attempt(
                  groupsApi.setRole(conversationId, user.id, role === 'ADMIN' ? 'MEMBER' : 'ADMIN'),
                )
              }
            >
              {role === 'ADMIN' ? 'Dismiss as admin' : 'Make admin'}
            </DropdownMenuItem>
            <DropdownMenuItem
              className="text-destructive"
              onSelect={() => {
                if (!window.confirm(`Remove ${user.displayName} from this group?`)) return;
                void attempt(groupsApi.removeMember(conversationId, user.id));
              }}
            >
              Remove from group
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </li>
  );
}
