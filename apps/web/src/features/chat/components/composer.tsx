'use client';

import { useQueryClient } from '@tanstack/react-query';
import { MESSAGE_BODY_MAX, type ConversationDto, type UserSummary } from '@zevora/contracts';
import { Pencil, Reply, SendHorizontal, Smile, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useMe } from '@/features/auth/api';
import { errorMessage } from '@/lib/api/errors';
import { cn } from '@/lib/utils';
import { useChatStore } from '@/stores/chat-store';
import { editMessage, sendMessage, sendTyping } from '../actions';
import { EmojiPicker } from './emoji-picker';
import { UserAvatar } from './user-avatar';

const TYPING_REFRESH_MS = 2500;
const TYPING_IDLE_MS = 4000;
/** "@" followed by a partial username, right before the caret. */
const MENTION_AT_CARET = /(^|\s)@([a-z0-9_.]{0,32})$/i;

export function Composer({
  conversation,
  onSent,
}: {
  conversation: ConversationDto | undefined;
  onSent?: () => void;
}) {
  const conversationId = conversation?.id ?? '';
  const queryClient = useQueryClient();
  const me = useMe().data;
  const replyTarget = useChatStore((s) => s.replyTarget[conversationId]);
  const editTarget = useChatStore((s) => s.editTarget[conversationId]);
  const setReplyTarget = useChatStore((s) => s.setReplyTarget);
  const setEditTarget = useChatStore((s) => s.setEditTarget);

  const [text, setText] = useState('');
  const [caret, setCaret] = useState(0);
  const [pickIndex, setPickIndex] = useState(0);
  const [mentionsClosed, setMentionsClosed] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const mentioned = useRef(new Map<string, string>()); // username → user id
  const ref = useRef<HTMLTextAreaElement>(null);
  const lastTypingEmit = useRef(0);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Starting an edit loads that message into the box; cancelling clears it. (Adjusting state
  // while rendering, keyed on the edit target, avoids an effect that would re-render twice.)
  const [loadedEditId, setLoadedEditId] = useState<string | undefined>();
  if (editTarget?.id !== loadedEditId) {
    setLoadedEditId(editTarget?.id);
    setText(editTarget?.body ?? '');
  }

  const stopTyping = () => {
    clearTimeout(idleTimer.current);
    if (lastTypingEmit.current) sendTyping(conversationId, false);
    lastTypingEmit.current = 0;
  };
  // Leaving the conversation must not leave a stale "typing…" for the other side.
  useEffect(() => () => stopTyping(), [conversationId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reply/edit just started: put the cursor back in the box.
  useEffect(() => {
    if (replyTarget || editTarget) ref.current?.focus();
  }, [replyTarget?.id, editTarget?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const resize = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  };
  useEffect(resize, [text]);

  // ── @mentions (groups only) ─────────────────────────────────────────────────
  const mentionQuery =
    conversation && conversation.type !== 'DIRECT' && !editTarget
      ? (MENTION_AT_CARET.exec(text.slice(0, caret))?.[2]?.toLowerCase() ?? null)
      : null;
  const suggestions: UserSummary[] =
    mentionQuery === null || mentionsClosed
      ? []
      : (conversation?.members ?? [])
          .map((m) => m.user)
          .filter(
            (u) =>
              u.id !== me?.id &&
              u.username &&
              (u.username.toLowerCase().startsWith(mentionQuery) ||
                u.displayName.toLowerCase().includes(mentionQuery)),
          )
          .slice(0, 5);
  const activePick = Math.min(pickIndex, Math.max(0, suggestions.length - 1));

  const insertAt = (insertion: string, replaceFrom = caret, replaceTo = caret) => {
    const next = text.slice(0, replaceFrom) + insertion + text.slice(replaceTo);
    setText(next);
    const position = replaceFrom + insertion.length;
    requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.setSelectionRange(position, position);
      setCaret(position);
    });
  };

  const pickMention = (user: UserSummary) => {
    const start = caret - (mentionQuery?.length ?? 0) - 1; // position of "@"
    mentioned.current.set(user.username!.toLowerCase(), user.id);
    insertAt(`@${user.username} `, start, caret);
  };

  // ── Typing + submit ─────────────────────────────────────────────────────────
  const onChange = (value: string, position: number) => {
    setText(value);
    setCaret(position);
    setMentionsClosed(false);
    if (editTarget) return;
    if (!value.trim()) return stopTyping();
    const now = Date.now();
    if (now - lastTypingEmit.current > TYPING_REFRESH_MS) {
      lastTypingEmit.current = now;
      sendTyping(conversationId, true);
    }
    clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(stopTyping, TYPING_IDLE_MS);
  };

  const submit = () => {
    const body = text.trim();
    if (!body || !conversation) return;
    stopTyping();

    if (editTarget) {
      const target = editTarget;
      setEditTarget(conversationId, undefined);
      setText('');
      if (body !== target.body) {
        editMessage(queryClient, target.id, body).catch((e: unknown) =>
          toast.error(errorMessage(e)),
        );
      }
      return;
    }

    // Only keep mentions whose "@name" is still in the text.
    const ids = [...mentioned.current]
      .filter(([username]) => new RegExp(`@${username}(?![a-z0-9_.])`, 'i').test(body))
      .map(([, id]) => id);
    const replyId = replyTarget?.id;
    setText('');
    setReplyTarget(conversationId, undefined);
    mentioned.current.clear();
    void sendMessage(queryClient, conversationId, body, {
      ...(replyId ? { replyToMessageId: replyId } : {}),
      ...(ids.length ? { mentions: ids } : {}),
    });
    onSent?.();
    ref.current?.focus();
  };

  const cancelContext = () => {
    setReplyTarget(conversationId, undefined);
    setEditTarget(conversationId, undefined);
    setText('');
  };

  const contextAuthor = replyTarget
    ? replyTarget.senderId === me?.id
      ? 'yourself'
      : (conversation?.members.find((m) => m.user.id === replyTarget.senderId)?.user.displayName ??
        'message')
    : null;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className="relative mx-3 mb-3 md:mx-5 md:mb-5"
    >
      {suggestions.length > 0 ? (
        <ul
          role="listbox"
          aria-label="Mention someone"
          className="glass-strong absolute right-0 bottom-full left-0 mb-2 overflow-hidden rounded-2xl p-1 shadow-xl"
        >
          {suggestions.map((user, i) => (
            <li key={user.id} role="option" aria-selected={i === activePick}>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault(); // keep focus (and the caret) in the textarea
                  pickMention(user);
                }}
                className={cn(
                  'flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left',
                  i === activePick ? 'bg-accent' : 'hover:bg-accent/60',
                )}
              >
                <UserAvatar name={user.displayName} seed={user.id} url={user.avatarUrl} size="sm" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">{user.displayName}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    @{user.username}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="glass-strong rounded-3xl p-2">
        {replyTarget || editTarget ? (
          <div className="mx-1 mb-2 flex items-center gap-2 rounded-xl border-l-4 border-primary bg-primary/10 px-3 py-1.5 text-sm">
            {editTarget ? (
              <Pencil className="size-4 shrink-0 text-primary" />
            ) : (
              <Reply className="size-4 shrink-0 text-primary" />
            )}
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-primary">
                {editTarget ? 'Editing message' : `Replying to ${contextAuthor}`}
              </p>
              <p className="truncate text-muted-foreground">
                {(editTarget ?? replyTarget)?.deletedForEveryone
                  ? 'This message was deleted'
                  : (editTarget ?? replyTarget)?.body}
              </p>
            </div>
            <button
              type="button"
              onClick={cancelContext}
              aria-label="Cancel"
              className="rounded-full p-1 text-muted-foreground hover:text-foreground"
            >
              <X className="size-4" />
            </button>
          </div>
        ) : null}

        <div className="flex items-end gap-1.5">
          <Popover open={emojiOpen} onOpenChange={setEmojiOpen}>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="rounded-full text-muted-foreground"
                aria-label="Emoji"
              >
                <Smile />
              </Button>
            </PopoverTrigger>
            <PopoverContent side="top" align="start" className="p-0">
              <EmojiPicker
                onPick={(emoji) => {
                  const el = ref.current;
                  insertAt(
                    emoji,
                    el?.selectionStart ?? text.length,
                    el?.selectionEnd ?? text.length,
                  );
                }}
              />
            </PopoverContent>
          </Popover>

          <textarea
            ref={ref}
            value={text}
            rows={1}
            maxLength={MESSAGE_BODY_MAX}
            placeholder={editTarget ? 'Edit your message' : 'Write a message'}
            aria-label="Message"
            onChange={(e) => onChange(e.target.value, e.target.selectionStart)}
            onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
            onKeyDown={(e) => {
              if (suggestions.length > 0) {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  const step = e.key === 'ArrowDown' ? 1 : -1;
                  setPickIndex((activePick + step + suggestions.length) % suggestions.length);
                  return;
                }
                if (e.key === 'Enter' || e.key === 'Tab') {
                  e.preventDefault();
                  pickMention(suggestions[activePick]!);
                  return;
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setMentionsClosed(true);
                  return;
                }
              }
              if (e.key === 'Escape' && (replyTarget || editTarget)) return cancelContext();
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                submit();
              }
            }}
            className="max-h-40 min-h-10 flex-1 resize-none bg-transparent px-2 py-2 text-[15px] outline-none placeholder:text-muted-foreground"
          />
          <Button
            type="submit"
            size="icon"
            variant="brand"
            className="rounded-full"
            disabled={!text.trim()}
            aria-label={editTarget ? 'Save edit' : 'Send'}
          >
            <SendHorizontal />
          </Button>
        </div>
      </div>
    </form>
  );
}
