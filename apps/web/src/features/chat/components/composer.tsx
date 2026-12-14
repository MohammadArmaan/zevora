'use client';

import { useQueryClient } from '@tanstack/react-query';
import {
  ASSISTANT_ID,
  ASSISTANT_NAME,
  CAPTION_MAX,
  MESSAGE_BODY_MAX,
  type ConversationDto,
  type Location,
  type UserSummary,
} from '@zevora/contracts';
import {
  BarChart3,
  Calendar,
  Camera,
  Contact,
  FileText,
  ImageIcon,
  MapPin,
  Mic,
  Paperclip,
  Pencil,
  Reply,
  SendHorizontal,
  Smile,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useMe } from '@/features/auth/api';
import { errorMessage } from '@/lib/api/errors';
import { cn } from '@/lib/utils';
import { useChatStore, type RichPayload } from '@/stores/chat-store';
import {
  editMessage,
  sendFiles,
  sendLocation,
  sendMessage,
  sendRich,
  sendTyping,
  stageFile,
  type StagedFile,
} from '../actions';
import { getDraft, saveDraft, setDraftOwner } from '../drafts';
import { checkFile, formatBytes } from '../media';
import { SuggestButton } from './ai-tools';
import { CameraDialog } from './camera-studio';
import { FunPicker } from './fun-picker';
import { EmojiPicker } from './emoji-picker';
import { UserAvatar } from './user-avatar';
import { useConversations } from '../api';
import { ContactDialog, EventDialog, LocationDialog, PollDialog } from './attach-dialogs';
import { canRecordAudio, VoiceRecorder } from './voice-recorder';

const TYPING_REFRESH_MS = 2500;
const TYPING_IDLE_MS = 4000;
/** "@" followed by a partial username, right before the caret. */
const MENTION_AT_CARET = /(^|\s)@([a-z0-9_.]{0,32})$/i;
/** The assistant can be called in any chat, so it sits in the @ list like a person. */
const ASSISTANT: UserSummary = {
  id: ASSISTANT_ID,
  username: 'zevora',
  displayName: ASSISTANT_NAME,
  avatarUrl: null,
  about: null,
  motto: null,
  memberSince: null,
};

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
  const enterToSend = me?.profile.preferences.enterToSend ?? true;
  const replyTarget = useChatStore((s) => s.replyTarget[conversationId]);
  const editTarget = useChatStore((s) => s.editTarget[conversationId]);
  const setReplyTarget = useChatStore((s) => s.setReplyTarget);
  const setEditTarget = useChatStore((s) => s.setEditTarget);

  const [text, setText] = useState(() => getDraft(conversationId));
  const [draftFor, setDraftFor] = useState(conversationId);
  const [caret, setCaret] = useState(0);
  const [pickIndex, setPickIndex] = useState(0);
  const [mentionsClosed, setMentionsClosed] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const [staged, setStaged] = useState<StagedFile[]>([]);
  const [location, setLocation] = useState<Location | null>(null);
  const [dialog, setDialog] = useState<'camera' | 'location' | 'contact' | 'poll' | 'event' | null>(
    null,
  );
  const conversations = useConversations().data;
  const [recording, setRecording] = useState(false);
  const [dragging, setDragging] = useState(false);
  const mediaInput = useRef<HTMLInputElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const mentioned = useRef(new Map<string, string>()); // username → user id
  const ref = useRef<HTMLTextAreaElement>(null);
  const lastTypingEmit = useRef(0);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Starting an edit loads that message into the box; cancelling clears it. (Adjusting state
  // while rendering, keyed on the edit target, avoids an effect that would re-render twice.)
  // Signed in (or switched account): load that account's draft for this chat.
  const [draftOwner, setOwnerSeen] = useState(me?.id);
  if (me?.id !== draftOwner) {
    setOwnerSeen(me?.id);
    if (me) {
      setDraftOwner(me.id, false);
      setText((current) => current || getDraft(conversationId));
    }
  }
  // Another chat: load whatever was left unsent there (state adjusted while rendering).
  if (conversationId !== draftFor) {
    setDraftFor(conversationId);
    setText(getDraft(conversationId));
  }
  const [loadedEditId, setLoadedEditId] = useState<string | undefined>();
  if (editTarget?.id !== loadedEditId) {
    setLoadedEditId(editTarget?.id);
    setText(editTarget?.body ?? '');
  }

  // The draft follows the box: kept while typing, gone once sent or emptied. An edit in
  // progress is not a draft.
  useEffect(() => {
    if (!editTarget && draftFor === conversationId) saveDraft(conversationId, text);
  }, [text, editTarget, draftFor, conversationId]);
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
    conversation && !editTarget
      ? (MENTION_AT_CARET.exec(text.slice(0, caret))?.[2]?.toLowerCase() ?? null)
      : null;
  const suggestions: UserSummary[] =
    mentionQuery === null || mentionsClosed
      ? []
      : [
          // Other people can only be mentioned in groups.
          ...(conversation && conversation.type !== 'DIRECT' ? conversation.members : []).map(
            (m) => m.user,
          ),
          ...(conversation?.aiEnabled
            ? [
                ASSISTANT,
                ...conversation.bots.map((bot) => ({
                  ...ASSISTANT,
                  id: bot.id,
                  username: bot.handle,
                  displayName: `${bot.emoji} ${bot.name}`,
                })),
              ]
            : []),
        ]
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
    // The assistant and bots aren't members: their "@name" is only text.
    const isBot = user.id === ASSISTANT_ID || conversation?.bots.some((b) => b.id === user.id);
    if (!isBot) mentioned.current.set(user.username!.toLowerCase(), user.id);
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

  const stageFiles = (files: File[]) => {
    if (editTarget || files.length === 0) return;
    setLocation(null);
    let count = staged.length;
    const accepted: StagedFile[] = [];
    for (const file of files) {
      const problem = checkFile(file, count);
      if (problem) {
        toast.error(problem);
        continue;
      }
      accepted.push(stageFile(file));
      count++;
    }
    if (accepted.length) setStaged((current) => [...current, ...accepted]);
  };

  const unstage = (key: string) =>
    setStaged((current) => {
      const gone = current.find((f) => f.key === key);
      if (gone?.previewUrl) URL.revokeObjectURL(gone.previewUrl);
      return current.filter((f) => f.key !== key);
    });

  const richSend = (type: 'CONTACT' | 'POLL' | 'EVENT', rich: RichPayload) => {
    if (!conversation) return;
    const replyId = replyTarget?.id;
    setReplyTarget(conversationId, undefined);
    void sendRich(queryClient, conversationId, type, rich, {
      ...(replyId ? { replyToMessageId: replyId } : {}),
    });
    onSent?.();
  };

  const sendVoice = (file: File, durationMs: number) => {
    setRecording(false);
    if (!conversation) return;
    const replyId = replyTarget?.id;
    setReplyTarget(conversationId, undefined);
    void sendFiles(
      queryClient,
      conversationId,
      [stageFile(file, { durationMs, voice: true })],
      '',
      {
        ...(replyId ? { replyToMessageId: replyId } : {}),
      },
    );
    onSent?.();
  };

  const hasPayload = !!text.trim() || staged.length > 0 || !!location;

  const submit = () => {
    const body = text.trim();
    if (!conversation || !hasPayload) return;
    if (staged.length && body.length > CAPTION_MAX) {
      return void toast.error(`Captions can be up to ${CAPTION_MAX} characters`);
    }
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
    const options = {
      ...(replyId ? { replyToMessageId: replyId } : {}),
      ...(ids.length ? { mentions: ids } : {}),
    };
    if (staged.length) {
      const files = staged;
      setStaged([]);
      void sendFiles(queryClient, conversationId, files, body, options);
    } else if (location) {
      const where = location;
      setLocation(null);
      void sendLocation(queryClient, conversationId, where, options);
      if (body) void sendMessage(queryClient, conversationId, body, {});
    } else {
      void sendMessage(queryClient, conversationId, body, options);
    }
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
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setDragging(false);
        stageFiles([...e.dataTransfer.files]);
      }}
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

      <div
        className={cn(
          'glass-strong rounded-3xl p-2 transition-shadow',
          dragging && 'ring-2 ring-primary',
        )}
      >
        {staged.length > 0 || location ? (
          <div
            className="mx-1 mb-2 flex gap-2 overflow-x-auto pb-1"
            aria-label="Attachments to send"
          >
            {location ? (
              <div className="relative flex items-center gap-2 rounded-xl bg-primary/10 py-2 pr-8 pl-3 text-sm">
                <MapPin className="size-4 text-primary" />
                <span>
                  <span className="block max-w-48 truncate font-medium">
                    {location.label ?? 'Current location'}
                  </span>
                  <span className="block text-xs text-muted-foreground">
                    {location.latitude.toFixed(4)}, {location.longitude.toFixed(4)}
                  </span>
                </span>
                <button
                  type="button"
                  aria-label="Remove location"
                  onClick={() => setLocation(null)}
                  className="absolute top-1 right-1 rounded-full p-1 text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            ) : null}
            {staged.map((f) => (
              <div
                key={f.key}
                className="relative flex h-16 shrink-0 items-center overflow-hidden rounded-xl bg-primary/10"
              >
                {f.previewUrl && f.kind === 'IMAGE' ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={f.previewUrl} alt={f.file.name} className="size-16 object-cover" />
                ) : f.previewUrl ? (
                  <video src={f.previewUrl} muted className="size-16 object-cover" />
                ) : (
                  <span className="flex items-center gap-2 px-3 pr-8 text-sm">
                    <FileText className="size-4 text-primary" />
                    <span className="max-w-32 truncate">{f.file.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {formatBytes(f.file.size)}
                    </span>
                  </span>
                )}
                <button
                  type="button"
                  aria-label={`Remove ${f.file.name}`}
                  onClick={() => unstage(f.key)}
                  className="absolute top-0.5 right-0.5 rounded-full bg-black/55 p-0.5 text-white"
                >
                  <X className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
        ) : null}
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

        {recording ? (
          <VoiceRecorder
            onSend={sendVoice}
            onCancel={() => setRecording(false)}
            onError={(message) => toast.error(message)}
          />
        ) : (
          <div className="flex items-end gap-1.5 max-sm:flex-wrap">
            <Popover open={attachOpen} onOpenChange={setAttachOpen}>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="rounded-full text-muted-foreground"
                  aria-label="Attach"
                  disabled={!!editTarget}
                >
                  <Paperclip />
                </Button>
              </PopoverTrigger>
              <PopoverContent side="top" align="start" className="w-52 p-1.5">
                {[
                  { label: 'Camera', icon: Camera, run: 'camera' as const },
                  { label: 'Photos & videos', icon: ImageIcon, run: 'media' as const },
                  { label: 'Document', icon: FileText, run: 'file' as const },
                  { label: 'Location', icon: MapPin, run: 'location' as const },
                  { label: 'Contact', icon: Contact, run: 'contact' as const },
                  { label: 'Poll', icon: BarChart3, run: 'poll' as const },
                  { label: 'Event', icon: Calendar, run: 'event' as const },
                ].map(({ label, icon: Icon, run }) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => {
                      setAttachOpen(false);
                      if (run === 'media') mediaInput.current?.click();
                      else if (run === 'file') fileInput.current?.click();
                      else setDialog(run);
                    }}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-sm hover:bg-accent"
                  >
                    <Icon className="size-4 text-primary" /> {label}
                  </button>
                ))}
              </PopoverContent>
            </Popover>
            <input
              ref={mediaInput}
              type="file"
              accept="image/*,video/*"
              multiple
              hidden
              aria-label="Choose photos or videos"
              onChange={(e) => {
                stageFiles([...(e.target.files ?? [])]);
                e.target.value = '';
              }}
            />
            <input
              ref={fileInput}
              type="file"
              multiple
              hidden
              aria-label="Choose documents"
              onChange={(e) => {
                stageFiles([...(e.target.files ?? [])]);
                e.target.value = '';
              }}
            />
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

            {editTarget ? null : (
              <FunPicker
                conversationId={conversationId}
                replyToMessageId={replyTarget?.id}
                onSent={() => {
                  setReplyTarget(conversationId, undefined);
                  onSent?.();
                }}
              />
            )}

            <textarea
              ref={ref}
              value={text}
              rows={1}
              maxLength={MESSAGE_BODY_MAX}
              placeholder={
                editTarget
                  ? 'Edit your message'
                  : staged.length || location
                    ? 'Add a caption'
                    : 'Write a message'
              }
              onPaste={(e) => {
                const files = [...e.clipboardData.files];
                if (files.length) {
                  e.preventDefault();
                  stageFiles(files);
                }
              }}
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
                  // With "Enter sends" off, only Ctrl/⌘ + Enter sends and Enter adds a line.
                  if (enterToSend || e.ctrlKey || e.metaKey) {
                    e.preventDefault();
                    submit();
                  }
                }
              }}
              className="max-h-40 min-h-10 min-w-0 flex-1 resize-none bg-transparent px-2 py-2 text-base outline-none placeholder:text-muted-foreground max-sm:order-first max-sm:basis-full sm:text-[15px]"
            />
            {conversation?.aiEnabled && !editTarget ? (
              <SuggestButton
                conversationId={conversationId}
                draft={text}
                onPick={(suggestion) => insertAt(suggestion, 0, text.length)}
              />
            ) : null}
            {hasPayload || editTarget || !canRecordAudio() ? (
              <Button
                type="submit"
                size="icon"
                variant="brand"
                className="rounded-full max-sm:ml-auto"
                disabled={!hasPayload}
                aria-label={editTarget ? 'Save edit' : 'Send'}
              >
                <SendHorizontal />
              </Button>
            ) : (
              <Button
                type="button"
                size="icon"
                variant="brand"
                className="rounded-full max-sm:ml-auto"
                aria-label="Record voice message"
                onClick={() => setRecording(true)}
              >
                <Mic />
              </Button>
            )}
          </div>
        )}
      </div>
      <CameraDialog
        open={dialog === 'camera'}
        onOpenChange={(open) => setDialog(open ? 'camera' : null)}
        onCapture={(file) => stageFiles([file])}
      />
      <LocationDialog
        open={dialog === 'location'}
        onOpenChange={(open) => setDialog(open ? 'location' : null)}
        onPick={(where) => {
          setStaged([]);
          setLocation(where);
        }}
      />
      <ContactDialog
        open={dialog === 'contact'}
        onOpenChange={(open) => setDialog(open ? 'contact' : null)}
        conversations={conversations ?? []}
        meId={me?.id}
        onPick={(userId) => richSend('CONTACT', { contactUserId: userId })}
      />
      <PollDialog
        open={dialog === 'poll'}
        onOpenChange={(open) => setDialog(open ? 'poll' : null)}
        onCreate={(poll) => richSend('POLL', { poll })}
      />
      <EventDialog
        open={dialog === 'event'}
        onOpenChange={(open) => setDialog(open ? 'event' : null)}
        onCreate={(calendarEvent) => richSend('EVENT', { calendarEvent })}
      />
    </form>
  );
}
