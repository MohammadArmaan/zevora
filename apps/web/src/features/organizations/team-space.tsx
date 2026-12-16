'use client';

import type { OrganizationDto } from '@zevora/contracts';
import { Code2, Loader2, PenTool, Users } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useMe } from '@/features/auth/api';
import { useCreateGroup } from '@/features/chat/api';
import { errorMessage } from '@/lib/api/errors';
import { useQueryClient } from '@tanstack/react-query';
import { organizationsKey } from './api';

const TOOLS = [
  {
    href: '/app/workspace',
    title: 'Whiteboards',
    text: 'Draw together, live.',
    icon: PenTool,
  },
  {
    href: '/app/workspace',
    title: 'Code sandbox',
    text: 'Write and run code together.',
    icon: Code2,
  },
];

function NewGroup({
  organization,
  open,
  onClose,
}: {
  organization: OrganizationDto;
  open: boolean;
  onClose: () => void;
}) {
  const me = useMe().data?.id;
  const router = useRouter();
  const queryClient = useQueryClient();
  const create = useCreateGroup();
  const [title, setTitle] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const others = organization.members.filter((m) => m.userId !== me);

  const toggle = (id: string) =>
    setChosen((now) => (now.includes(id) ? now.filter((x) => x !== id) : [...now, id]));

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New group in {organization.name}</DialogTitle>
          <DialogDescription>Only people in your organisation can be in it.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate(
              { title: title.trim(), memberIds: chosen },
              {
                onSuccess: (chat) => {
                  void queryClient.invalidateQueries({ queryKey: organizationsKey });
                  onClose();
                  router.push(`/app/c/${chat.id}`);
                },
                onError: (error) => toast.error(errorMessage(error)),
              },
            );
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="group-name">Name</Label>
            <Input
              id="group-name"
              value={title}
              maxLength={80}
              placeholder="Design, Engineering…"
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <fieldset className="grid max-h-60 gap-1 overflow-y-auto">
            <legend className="mb-1 text-sm font-medium">People</legend>
            {others.map((member) => (
              <label key={member.userId} className="flex items-center gap-2 py-1 text-sm">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  checked={chosen.includes(member.userId)}
                  onChange={() => toggle(member.userId)}
                />
                {member.displayName}
                {member.username && (
                  <span className="text-muted-foreground">@{member.username}</span>
                )}
              </label>
            ))}
          </fieldset>
          <DialogFooter>
            <Button
              type="submit"
              disabled={create.isPending || !title.trim() || chosen.length === 0}
            >
              {create.isPending && <Loader2 className="animate-spin" />}
              Create group
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** What the organisation gets: its groups, and the shared tools. */
export function TeamSpace({ organization }: { organization: OrganizationDto }) {
  const [creating, setCreating] = useState(false);
  const alone = organization.members.length < 2;

  return (
    <div className="grid gap-4">
      <ul className="grid gap-2 sm:grid-cols-2">
        {TOOLS.map(({ href, title, text, icon: Icon }) => (
          <li key={title}>
            <Link href={href} className="glass flex items-center gap-3 rounded-2xl border p-3">
              <Icon className="size-5 shrink-0 text-primary" aria-hidden />
              <span>
                <span className="block text-sm font-medium">{title}</span>
                <span className="block text-xs text-muted-foreground">{text}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>

      <div className="flex items-center justify-between gap-3">
        <h3 className="font-semibold">Groups</h3>
        <Button size="sm" variant="outline" disabled={alone} onClick={() => setCreating(true)}>
          New group
        </Button>
      </div>
      <ul className="divide-y divide-border">
        {organization.groups.map((group) => (
          <li key={group.id}>
            <Link href={`/app/c/${group.id}`} className="flex items-center gap-3 py-3 text-sm">
              <Users className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{group.title}</span>
              <span className="text-xs text-muted-foreground">
                {group.general ? 'Everyone' : `${group.memberCount} people`}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {alone && <p className="text-xs text-muted-foreground">Add someone to start more groups.</p>}
      {creating && <NewGroup organization={organization} open onClose={() => setCreating(false)} />}
    </div>
  );
}
