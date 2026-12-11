'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { botInputSchema, type BotDto, type BotInput } from '@zevora/contracts';
import { Loader2, MoreVertical, Sparkles } from 'lucide-react';
import { useRouter } from 'next/navigation';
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
import { Textarea } from '@/components/ui/textarea';
import { keys } from '@/features/chat/cache';
import { botKeys, botsApi } from '@/features/chat/bots';
import { usePublishToggle } from '@/features/chat/components/publish-button';
import { errorMessage } from '@/lib/api/errors';
import { AutoReplyPanel } from './auto-reply-panel';

const EMPTY: BotInput = { name: '', handle: '', emoji: '🤖', about: '', instructions: '' };
const failed = (error: unknown) => toast.error(errorMessage(error));

export function BotForm({
  initial,
  id,
  onDone,
  savedMessage = 'Bot saved. Add it from a chat’s menu.',
}: {
  initial: BotInput;
  id: string | undefined;
  /** Gets the saved bot; nothing when cancelled. */
  onDone: (saved?: BotDto) => void;
  savedMessage?: string;
}) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState(initial);
  const [problem, setProblem] = useState('');
  const save = useMutation({
    mutationFn: (input: BotInput) => (id ? botsApi.update(id, input) : botsApi.create(input)),
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({ queryKey: botKeys });
      if (savedMessage) toast.success(savedMessage);
      onDone(saved);
    },
    onError: (error) => setProblem(errorMessage(error)),
  });
  const field = (key: keyof BotInput) => ({
    id: `bot-${key}`,
    value: value[key],
    onChange: (e: { target: { value: string } }) => setValue({ ...value, [key]: e.target.value }),
  });
  return (
    <form
      className="grid gap-3 rounded-2xl border p-4"
      onSubmit={(e) => {
        e.preventDefault();
        const parsed = botInputSchema.safeParse(value);
        if (!parsed.success) {
          const issue = parsed.error.issues[0];
          return setProblem(`${String(issue?.path[0] ?? '')}: ${issue?.message}`);
        }
        setProblem('');
        save.mutate(parsed.data);
      }}
    >
      <div className="grid grid-cols-[5rem_1fr] gap-3">
        <div className="grid gap-1">
          <Label htmlFor="bot-emoji">Emoji</Label>
          <Input {...field('emoji')} />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="bot-name">Name</Label>
          <Input {...field('name')} maxLength={40} />
        </div>
      </div>
      <div className="grid gap-1">
        <Label htmlFor="bot-handle">Handle (ends in “bot”)</Label>
        <Input {...field('handle')} maxLength={31} placeholder="quiz_bot" />
      </div>
      <div className="grid gap-1">
        <Label htmlFor="bot-about">About</Label>
        <Input {...field('about')} maxLength={160} />
      </div>
      <div className="grid gap-1">
        <Label htmlFor="bot-instructions">What it does and how it behaves</Label>
        <Textarea {...field('instructions')} maxLength={2000} rows={6} />
      </div>
      {problem ? (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={() => onDone()}>
          Cancel
        </Button>
        <Button type="submit" variant="brand" disabled={save.isPending}>
          Save bot
        </Button>
      </div>
    </form>
  );
}

function BotRow({ bot, onEdit }: { bot: BotDto; onEdit: () => void }) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [trying, setTrying] = useState(false);
  const [message, setMessage] = useState('');
  const publish = usePublishToggle(bot);
  const test = useMutation({
    mutationFn: (text: string) => botsApi.test(bot.id, text),
    onError: failed,
  });
  return (
    <li className="grid gap-2 py-3">
      <div className="flex items-center gap-3">
        <span className="text-2xl">{bot.emoji}</span>
        <div className="min-w-0">
          <p className="truncate font-medium">{bot.name}</p>
          <p className="truncate text-xs text-muted-foreground">
            {bot.published ? 'Public' : 'Private'} · @{bot.handle}{' '}
            {bot.about ? `· ${bot.about}` : ''}
          </p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size="icon-sm"
              variant="ghost"
              className="ml-auto shrink-0 rounded-full"
              aria-label={`Actions for ${bot.name}`}
            >
              <MoreVertical />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-40">
            <DropdownMenuItem disabled={publish.isPending} onSelect={publish.toggle}>
              {publish.label}
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                botsApi
                  .openChat(bot.id)
                  .then(async (chat) => {
                    await queryClient.invalidateQueries({ queryKey: keys.conversations });
                    router.push(`/app/c/${chat.id}`);
                  })
                  .catch(failed);
              }}
            >
              Chat
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setTrying((v) => !v)}>Try</DropdownMenuItem>
            <DropdownMenuItem onSelect={onEdit}>Edit</DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              onSelect={() => {
                if (!window.confirm(`Delete ${bot.name}? It leaves every chat.`)) return;
                botsApi
                  .remove(bot.id)
                  .then(() => queryClient.invalidateQueries({ queryKey: botKeys }))
                  .catch(failed);
              }}
            >
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {trying ? (
        <form
          className="grid gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (message.trim()) test.mutate(message);
          }}
        >
          <Input
            aria-label={`Message ${bot.name}`}
            placeholder="Say something and press Enter"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
          {test.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
          {test.data ? (
            <p className="rounded-xl bg-muted p-3 text-sm whitespace-pre-wrap">{test.data.reply}</p>
          ) : null}
        </form>
      ) : null}
    </li>
  );
}

export function BotsPanel() {
  const bots = useQuery({ queryKey: botKeys, queryFn: botsApi.list });
  const [idea, setIdea] = useState('');
  const [editing, setEditing] = useState<{ id?: string; initial: BotInput }>();
  const draft = useMutation({
    mutationFn: botsApi.draft,
    onSuccess: (initial) => setEditing({ initial }),
    onError: failed,
  });
  return (
    <div className="grid gap-5">
      <AutoReplyPanel />
      <h2 className="font-display text-lg font-bold">Your bots</h2>
      {editing ? (
        <BotForm
          key={editing.id ?? editing.initial.handle}
          id={editing.id}
          initial={editing.initial}
          onDone={() => setEditing(undefined)}
        />
      ) : (
        <form
          className="grid gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (idea.trim().length >= 5) draft.mutate(idea.trim());
          }}
        >
          <Label htmlFor="bot-idea">Describe the bot you want</Label>
          <Textarea
            id="bot-idea"
            value={idea}
            maxLength={600}
            placeholder="A quiz master that asks our group movie trivia and keeps the banter going"
            onChange={(e) => setIdea(e.target.value)}
          />
          <div className="flex gap-2">
            <Button
              type="submit"
              variant="brand"
              disabled={idea.trim().length < 5 || draft.isPending}
            >
              {draft.isPending ? <Loader2 className="animate-spin" /> : <Sparkles />} Design it
            </Button>
            <Button type="button" variant="ghost" onClick={() => setEditing({ initial: EMPTY })}>
              Write it myself
            </Button>
          </div>
        </form>
      )}
      <ul className="divide-y">
        {bots.data?.items.map((bot) => (
          <BotRow
            key={bot.id}
            bot={bot}
            onEdit={() => {
              const { id, ...initial } = bot;
              setEditing({ id, initial });
            }}
          />
        ))}
      </ul>
    </div>
  );
}
