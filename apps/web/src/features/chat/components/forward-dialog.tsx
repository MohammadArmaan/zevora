'use client';

import type { MessageDto } from '@zevora/contracts';
import { Check, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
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
import { errorMessage } from '@/lib/api/errors';
import { cn } from '@/lib/utils';
import { FORWARD_MAX_TARGETS } from '@zevora/contracts';
import { forwardMessage } from '../actions';
import { useConversations } from '../api';
import { titleOf } from '../format';
import { UserAvatar } from './user-avatar';

export function ForwardDialog({
  message,
  onClose,
}: {
  message: MessageDto | undefined;
  onClose: () => void;
}) {
  const { data: conversations } = useConversations();
  const [selected, setSelected] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [sending, setSending] = useState(false);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = (conversations ?? []).filter((c) => !c.locked && !c.notices);
    return q ? all.filter((c) => titleOf(c).toLowerCase().includes(q)) : all;
  }, [conversations, query]);

  const close = () => {
    setSelected([]);
    setQuery('');
    onClose();
  };

  const toggle = (id: string) =>
    setSelected((current) =>
      current.includes(id)
        ? current.filter((x) => x !== id)
        : current.length < FORWARD_MAX_TARGETS
          ? [...current, id]
          : current,
    );

  const send = async () => {
    if (!message) return;
    setSending(true);
    try {
      await forwardMessage(message.id, selected);
      toast.success(`Forwarded to ${selected.length} ${selected.length === 1 ? 'chat' : 'chats'}`);
      close();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={!!message} onOpenChange={(open) => !open && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Forward message</DialogTitle>
          <DialogDescription>Pick up to {FORWARD_MAX_TARGETS} chats.</DialogDescription>
        </DialogHeader>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search chats"
            aria-label="Search chats"
            className="pl-10"
          />
        </div>
        <ul className="scroll-slim max-h-72 space-y-1 overflow-y-auto">
          {visible.map((c) => {
            const on = selected.includes(c.id);
            return (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => toggle(c.id)}
                  aria-pressed={on}
                  className={cn(
                    'flex w-full items-center gap-3 rounded-2xl px-3 py-2 text-left transition-colors',
                    on ? 'bg-primary/10' : 'hover:bg-accent/60',
                  )}
                >
                  <UserAvatar
                    name={titleOf(c)}
                    seed={c.peer?.id ?? c.id}
                    url={c.peer?.avatarUrl}
                    emoji={c.botChat?.emoji}
                  />
                  <span className="min-w-0 flex-1 truncate font-semibold">{titleOf(c)}</span>
                  <span
                    className={cn(
                      'grid size-6 place-items-center rounded-full border',
                      on ? 'border-primary bg-primary text-primary-foreground' : 'border-border',
                    )}
                  >
                    {on ? <Check className="size-4" /> : null}
                  </span>
                </button>
              </li>
            );
          })}
          {visible.length === 0 ? (
            <li className="py-8 text-center text-sm text-muted-foreground">No chats found.</li>
          ) : null}
        </ul>
        <DialogFooter>
          <Button variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button
            variant="brand"
            disabled={selected.length === 0 || sending}
            onClick={() => void send()}
          >
            {sending ? 'Sending…' : `Send${selected.length ? ` (${selected.length})` : ''}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
