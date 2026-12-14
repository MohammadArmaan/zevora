'use client';

import type { ConversationDto } from '@zevora/contracts';
import { Check } from 'lucide-react';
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
import { errorMessage } from '@/lib/api/errors';
import { cn } from '@/lib/utils';
import { useChatControls } from '../controls';
import { DISAPPEAR_OPTIONS } from '../format';

/** Pick how long new messages last before they are wiped for everyone. */
export function DisappearDialog({
  conversation,
  open,
  onOpenChange,
}: {
  conversation: ConversationDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const controls = useChatControls(conversation.id);
  const [busy, setBusy] = useState<number | null>(null);
  const choose = async (seconds: number) => {
    if (seconds === conversation.disappearAfter) return;
    setBusy(seconds);
    try {
      await controls.setDisappearing(seconds);
      onOpenChange(false);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Disappearing messages</DialogTitle>
          <DialogDescription>
            New messages in this chat are deleted for everyone after the time you choose. Messages
            already here are not affected.
          </DialogDescription>
        </DialogHeader>
        <div role="radiogroup" aria-label="Disappear after" className="space-y-1">
          {DISAPPEAR_OPTIONS.map((option) => {
            const selected = option.seconds === conversation.disappearAfter;
            return (
              <button
                key={option.seconds}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={busy !== null}
                onClick={() => void choose(option.seconds)}
                className={cn(
                  'flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-sm transition-colors hover:bg-accent',
                  selected && 'bg-accent font-semibold',
                )}
              >
                {option.label}
                {selected ? <Check className="size-4 text-primary" /> : null}
              </button>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Delete a direct chat or clear a group's history, for yourself only. */
export function DeleteChatDialog({
  conversation,
  open,
  onOpenChange,
  onDone,
}: {
  conversation: ConversationDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: () => void;
}) {
  const controls = useChatControls(conversation.id);
  const [busy, setBusy] = useState(false);
  const direct = conversation.type === 'DIRECT';
  const confirm = async () => {
    setBusy(true);
    try {
      await controls.deleteForMe(conversation.type);
      onOpenChange(false);
      onDone();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{direct ? 'Delete this chat?' : 'Clear this chat?'}</DialogTitle>
          <DialogDescription>
            {direct
              ? 'The messages are removed from your devices only. The other person keeps their copy, and the chat comes back if either of you writes again.'
              : 'The messages are removed from your devices only. Everyone else keeps theirs. To leave the group, use Group info.'}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={() => void confirm()} disabled={busy}>
            {direct ? 'Delete chat' : 'Clear chat'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
