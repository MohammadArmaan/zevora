'use client';

import { Loader2, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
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

/** What joining does, spelled out before anyone types the phrase. */
export const LOCK_EFFECTS = [
  'You can chat and call only with people in this organisation.',
  'Your other chats stay readable, but nothing can be sent or received in them.',
  'People outside cannot find you, and you cannot find them.',
  'This lasts until you leave or are removed.',
];

/** The second check: type `CONFIRM <username>`, so no single tap can lock an account. */
export function ConfirmPhraseDialog({
  open,
  onOpenChange,
  title,
  warning,
  effects = [],
  action,
  pending,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  warning: string;
  effects?: string[];
  action: string;
  pending: boolean;
  onConfirm: (confirmation: string) => void;
}) {
  const username = useMe().data?.username;
  const [typed, setTyped] = useState('');
  const phrase = `CONFIRM ${username ?? ''}`;
  const matches = !!username && typed.trim().toLowerCase() === phrase.toLowerCase();

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setTyped('');
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (matches) onConfirm(typed.trim());
          }}
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldAlert className="size-5 shrink-0 text-destructive" /> {title}
            </DialogTitle>
            <DialogDescription>{warning}</DialogDescription>
          </DialogHeader>
          {effects.length > 0 && (
            <ul className="list-disc space-y-1 pl-5 text-sm">
              {effects.map((effect) => (
                <li key={effect}>{effect}</li>
              ))}
            </ul>
          )}
          <div className="grid gap-1.5">
            <Label htmlFor="confirm-phrase">
              Type <span className="font-mono font-semibold">{phrase}</span> to go ahead
            </Label>
            <Input
              id="confirm-phrase"
              value={typed}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setTyped(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!matches || pending}>
              {pending && <Loader2 className="animate-spin" />}
              {action}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
