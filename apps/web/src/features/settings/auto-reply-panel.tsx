'use client';

import type { Preferences } from '@zevora/contracts';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useMe, useUpdatePreferences } from '@/features/auth/api';
import { errorMessage } from '@/lib/api/errors';

type AutoReply = Preferences['autoReply'];

/** Your general bot: answers for you when you are busy. */
export function AutoReplyPanel() {
  const auto = useMe().data?.profile.preferences.autoReply;
  return auto ? <Panel auto={auto} /> : null;
}

function Panel({ auto }: { auto: AutoReply }) {
  const update = useUpdatePreferences();
  const [instructions, setInstructions] = useState(auto.instructions);
  const save = (change: Partial<AutoReply>) =>
    update.mutate(
      { autoReply: { ...auto, ...change } },
      { onError: (error) => toast.error(errorMessage(error)) },
    );
  const overrides = Object.keys(auto.chats).length;

  return (
    <section aria-labelledby="auto-reply-title" className="grid gap-3 rounded-2xl border p-4">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <h2 id="auto-reply-title" className="font-display text-lg font-bold">
            Reply for me
          </h2>
          <p className="text-sm text-muted-foreground">
            Answers your direct messages when you are busy. Replies are labelled “Auto-reply”.
          </p>
        </div>
        <Switch
          aria-label="Reply for me"
          checked={auto.enabled}
          disabled={update.isPending}
          onCheckedChange={(enabled) => save({ enabled })}
        />
      </div>

      <fieldset className="flex flex-wrap gap-4 text-sm">
        <legend className="sr-only">When to reply</legend>
        {(
          [
            ['away', 'Only when I’m away'],
            ['always', 'Always'],
          ] as const
        ).map(([value, label]) => (
          <label key={value} className="flex items-center gap-2">
            <input
              type="radio"
              name="auto-when"
              checked={auto.when === value}
              onChange={() => save({ when: value })}
            />
            {label}
          </label>
        ))}
      </fieldset>

      <label className="flex items-center gap-3 text-sm">
        <span className="flex-1">Also reply in groups when someone @mentions me</span>
        <Switch checked={auto.groups} onCheckedChange={(groups) => save({ groups })} />
      </label>

      <div className="grid gap-1">
        <Label htmlFor="auto-instructions">What it should know and say</Label>
        <Textarea
          id="auto-instructions"
          value={instructions}
          maxLength={1000}
          rows={4}
          placeholder="I’m in exams until Friday. Say I’ll reply in the evening. For project work, ask for the deadline."
          onChange={(e) => setInstructions(e.target.value)}
        />
      </div>
      {instructions !== auto.instructions ? (
        <Button
          size="sm"
          variant="brand"
          className="justify-self-end"
          disabled={update.isPending}
          onClick={() => save({ instructions })}
        >
          Save instructions
        </Button>
      ) : null}
      <p className="text-xs text-muted-foreground">
        To answer you, recent messages from that chat are sent to Groq. You can turn this on or off
        for a single chat from its menu, under “Bots in this chat”.
        {overrides ? ` ${overrides} chat(s) have their own setting.` : ''}
      </p>
    </section>
  );
}
