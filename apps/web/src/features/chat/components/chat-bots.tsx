'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import {
  ASSISTANT_NAME,
  CHAT_NOTES_MAX,
  type BotInput,
  type ConversationDto,
} from '@zevora/contracts';
import Link from 'next/link';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useMe, useUpdatePreferences } from '@/features/auth/api';
import { BotForm } from '@/features/settings/bots-panel';
import { errorMessage } from '@/lib/api/errors';
import { botKeys, botsApi } from '../bots';
import { groupsApi } from '../groups';

const failed = (error: unknown) => toast.error(errorMessage(error));

/** Starting points for a bot made for one chat. Handles are global, so they get a suffix. */
const IDEAS: ReadonlyArray<{ label: string; bot: BotInput }> = [
  {
    label: '📚 Exam helper',
    bot: {
      name: 'Exam helper',
      handle: 'exam',
      emoji: '📚',
      about: 'Answers exam and study questions',
      instructions:
        'Help this chat prepare for exams. Explain answers step by step in simple words, give a short example, and say when you are not sure.',
    },
  },
  {
    label: '💻 Code mentor',
    bot: {
      name: 'Code mentor',
      handle: 'code',
      emoji: '💻',
      about: 'Helps with code and bugs',
      instructions:
        'Answer programming questions. Find the cause of a bug before suggesting a fix, show short working code, and explain why it works.',
    },
  },
  {
    label: '✍️ Start from scratch',
    bot: { name: '', handle: '', emoji: '🤖', about: '', instructions: '' },
  },
];

const withSuffix = (bot: BotInput): BotInput =>
  bot.handle
    ? { ...bot, handle: `${bot.handle}_${Math.random().toString(36).slice(2, 6)}_bot` }
    : bot;

export function ChatBotsDialog({
  conversation,
  canManage,
  open,
  onClose,
}: {
  conversation: ConversationDto;
  /** Either person in a DM, or a group's admins. */
  canManage: boolean;
  open: boolean;
  onClose: () => void;
}) {
  // Bots may have been made elsewhere since the app loaded, so ask again each time.
  const mine = useQuery({ queryKey: botKeys, queryFn: botsApi.list, enabled: open, staleTime: 0 });
  const change = useMutation({
    mutationFn: ({ id, add }: { id: string; add: boolean }) =>
      add ? botsApi.addToChat(conversation.id, id) : botsApi.removeFromChat(conversation.id, id),
    onError: failed,
  });
  const [designing, setDesigning] = useState<BotInput>();
  const addable = mine.data?.items.filter((b) => !conversation.bots.some((c) => c.id === b.id));

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Bots in this chat</DialogTitle>
          <DialogDescription>
            Anyone here can call a bot by its @handle. When a bot answers, recent messages are sent
            to Groq to write the reply.
          </DialogDescription>
        </DialogHeader>

        {designing ? (
          <BotForm
            key={designing.handle}
            id={undefined}
            initial={designing}
            savedMessage="Bot created and added to this chat"
            onDone={(saved) => {
              setDesigning(undefined);
              if (saved) change.mutate({ id: saved.id, add: true });
            }}
          />
        ) : (
          <>
            <ul className="grid gap-3">
              {conversation.aiEnabled && canManage ? (
                <BotItem
                  key={`zevora|${conversation.assistantNotes}`}
                  conversationId={conversation.id}
                  id="zevora"
                  emoji="✨"
                  name={ASSISTANT_NAME}
                  handle="zevora"
                  notes={conversation.assistantNotes}
                  canSetUp
                />
              ) : null}
              {conversation.bots.map((bot) => (
                <BotItem
                  // Re-keyed so another admin's change replaces what the form shows.
                  key={`${bot.id}|${bot.notes}|${bot.answersQuestions}`}
                  conversationId={conversation.id}
                  id={bot.id}
                  emoji={bot.emoji}
                  name={bot.name}
                  handle={bot.handle}
                  notes={bot.notes}
                  answersQuestions={bot.answersQuestions}
                  canSetUp={canManage}
                  onRemove={
                    canManage || bot.mine
                      ? () => change.mutate({ id: bot.id, add: false })
                      : undefined
                  }
                />
              ))}
              {conversation.bots.length === 0 ? (
                <li className="text-sm text-muted-foreground">None of your own bots here yet.</li>
              ) : null}
              {canManage
                ? addable?.map((bot) => (
                    <li key={bot.id} className="flex items-center gap-3 text-sm">
                      <span className="text-xl">{bot.emoji}</span>
                      <span className="truncate">{bot.name}</span>
                      <Button
                        size="sm"
                        variant="outline"
                        className="ml-auto"
                        onClick={() => change.mutate({ id: bot.id, add: true })}
                      >
                        Add
                      </Button>
                    </li>
                  ))
                : null}
            </ul>

            {canManage ? (
              <div className="grid gap-2">
                <p className="text-sm font-semibold">Design a bot for this chat</p>
                <div className="flex flex-wrap gap-2">
                  {IDEAS.map((idea) => (
                    <Button
                      key={idea.label}
                      size="sm"
                      variant="outline"
                      onClick={() => setDesigning(withSuffix(idea.bot))}
                    >
                      {idea.label}
                    </Button>
                  ))}
                </div>
              </div>
            ) : null}
            <ReplyForMe conversation={conversation} />
            <Button asChild variant="link" className="justify-self-start px-0">
              <Link href="/app/settings/bots">Manage all your bots</Link>
            </Button>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function BotItem({
  conversationId,
  id,
  emoji,
  name,
  handle,
  notes,
  answersQuestions,
  canSetUp,
  onRemove,
}: {
  conversationId: string;
  id: string;
  emoji: string;
  name: string;
  handle: string;
  notes: string;
  /** Left out for Zevora AI, which only answers when called. */
  answersQuestions?: boolean;
  canSetUp: boolean;
  onRemove?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState({ notes, answersQuestions: answersQuestions ?? false });
  const save = useMutation({
    mutationFn: () => groupsApi.setBotSettings(conversationId, id, value),
    onSuccess: () => toast.success(`Saved for this chat`),
    onError: failed,
  });
  return (
    <li className="grid gap-2 text-sm">
      <div className="flex items-center gap-3">
        <span className="text-xl">{emoji}</span>
        <span className="min-w-0">
          <span className="block truncate font-medium">{name}</span>
          <span className="block truncate text-xs text-muted-foreground">@{handle}</span>
        </span>
        <span className="ml-auto flex gap-1">
          {canSetUp ? (
            <Button
              size="sm"
              variant="ghost"
              aria-expanded={open}
              aria-label={`Set up ${name}`}
              onClick={() => setOpen((v) => !v)}
            >
              Set up
            </Button>
          ) : null}
          {onRemove ? (
            <Button size="sm" variant="ghost" onClick={onRemove}>
              Remove
            </Button>
          ) : null}
        </span>
      </div>
      {open ? (
        <form
          className="grid gap-2 rounded-xl border p-3"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate();
          }}
        >
          <Textarea
            aria-label={`Instructions for ${name} in this chat`}
            value={value.notes}
            maxLength={CHAT_NOTES_MAX}
            rows={3}
            placeholder="Only for this chat. e.g. We are preparing for the DBMS exam; answer from the syllabus."
            onChange={(e) => setValue({ ...value, notes: e.target.value })}
          />
          {answersQuestions !== undefined ? (
            <label className="flex items-center gap-3">
              <span className="flex-1">Answer questions without being tagged</span>
              <Switch
                checked={value.answersQuestions}
                onCheckedChange={(next) => setValue({ ...value, answersQuestions: next })}
              />
            </label>
          ) : null}
          <Button
            type="submit"
            size="sm"
            variant="brand"
            className="justify-self-end"
            disabled={save.isPending}
          >
            Save
          </Button>
        </form>
      ) : null}
    </li>
  );
}

/** Your own "reply for me" choice for this chat; the rest is set in Settings → Bots. */
function ReplyForMe({ conversation }: { conversation: ConversationDto }) {
  const auto = useMe().data?.profile.preferences.autoReply;
  const update = useUpdatePreferences();
  if (!auto) return null;
  const direct = conversation.type === 'DIRECT';
  const byDefault = auto.enabled && (direct || auto.groups) ? 'on' : 'off';
  return (
    <label className="flex items-center gap-3 border-t pt-3 text-sm">
      <span className="flex-1">
        <span className="block font-semibold">Reply for me here</span>
        <span className="block text-xs text-muted-foreground">
          {direct ? 'When you are busy.' : 'When someone @mentions you and you are busy.'}
        </span>
      </span>
      <select
        aria-label="Reply for me in this chat"
        className="rounded-md border bg-background px-2 py-1"
        value={auto.chats[conversation.id] ?? 'default'}
        disabled={update.isPending}
        onChange={(e) => {
          const chats = { ...auto.chats };
          if (e.target.value === 'default') delete chats[conversation.id];
          else chats[conversation.id] = e.target.value as 'on' | 'off';
          update.mutate({ autoReply: { ...auto, chats } }, { onError: failed });
        }}
      >
        <option value="default">Default ({byDefault})</option>
        <option value="on">On</option>
        <option value="off">Off</option>
      </select>
    </label>
  );
}
