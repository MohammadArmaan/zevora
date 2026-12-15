'use client';

import { useQueryClient } from '@tanstack/react-query';
import {
  MESSAGE_DELETE_EVERYONE_WINDOW_MS,
  MESSAGE_EDIT_WINDOW_MS,
  type MessageDto,
} from '@zevora/contracts';
import {
  ChevronDown,
  Copy,
  Download,
  Forward,
  Pencil,
  Reply,
  SmilePlus,
  Sparkles,
  Sticker,
  Trash2,
} from 'lucide-react';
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { errorMessage } from '@/lib/api/errors';
import { cn } from '@/lib/utils';
import { deleteMessage, reactToMessage, sendMessage } from '../actions';
import { funApi } from '../fun';
import { EmojiPicker } from './emoji-picker';
import { saveAttachment } from './message-media';

const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

export interface MessageActionHandlers {
  onReply: (message: MessageDto) => void;
  onEdit: (message: MessageDto) => void;
  onForward: (message: MessageDto) => void;
}

export function MessageActions({
  message,
  mine,
  meId,
  assistantRemovable,
  handlers,
}: {
  message: MessageDto;
  mine: boolean;
  meId: string;
  /** Either side of a 1:1 chat, or a group admin, may remove an AI answer for everyone. */
  assistantRemovable: boolean;
  handlers: MessageActionHandlers;
}) {
  const queryClient = useQueryClient();
  const [reactOpen, setReactOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const assistantReply = message.metadata.ai === true && message.senderId === null;
  // Taken when the menu opens (not during render) so the edit/delete windows are judged fresh.
  const [openedAt, setOpenedAt] = useState(0);
  const age = openedAt - Date.parse(message.createdAt);
  const canEdit = mine && message.type === 'TEXT' && age < MESSAGE_EDIT_WINDOW_MS;
  // Whoever called the assistant can also take its answer down.
  const canDeleteForEveryone = assistantReply
    ? assistantRemovable || message.metadata.requestedBy === meId
    : mine && age < MESSAGE_DELETE_EVERYONE_WINDOW_MS;
  const myReaction = message.reactions.find((r) => r.userIds.includes(meId))?.emoji;

  const react = (emoji: string) => {
    setReactOpen(false);
    setShowAll(false);
    // Picking the emoji you already used takes it back.
    reactToMessage(queryClient, message, emoji === myReaction ? null : emoji).catch((e: unknown) =>
      toast.error(errorMessage(e)),
    );
  };

  const remove = (scope: 'me' | 'everyone') => {
    setConfirmDelete(false);
    deleteMessage(queryClient, message, scope).catch((e: unknown) => toast.error(errorMessage(e)));
  };

  return (
    <div
      className={cn(
        // Always reachable on touch screens; revealed on hover/focus with a mouse.
        'flex items-center gap-0.5 self-center opacity-100 transition-opacity md:opacity-0 md:group-hover/msg:opacity-100 md:group-focus-within/msg:opacity-100',
        mine && 'flex-row-reverse',
      )}
    >
      <Popover
        open={reactOpen}
        onOpenChange={(open) => {
          setReactOpen(open);
          if (!open) setShowAll(false);
        }}
      >
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-7 rounded-full text-muted-foreground"
            aria-label="React"
          >
            <SmilePlus className="size-4" />
          </Button>
        </PopoverTrigger>
        <PopoverContent side="top" className={showAll ? 'p-0' : 'flex gap-0.5 rounded-full p-1'}>
          {showAll ? (
            <EmojiPicker onPick={react} />
          ) : (
            <>
              {QUICK_REACTIONS.map((emoji) => (
                <button
                  key={emoji}
                  onClick={() => react(emoji)}
                  aria-label={`React ${emoji}`}
                  className={cn(
                    'grid size-9 place-items-center rounded-full text-xl transition-transform hover:scale-125 hover:bg-accent',
                    emoji === myReaction && 'bg-accent',
                  )}
                >
                  {emoji}
                </button>
              ))}
              <button
                onClick={() => setShowAll(true)}
                aria-label="More emojis"
                className="grid size-9 place-items-center rounded-full text-lg text-muted-foreground hover:bg-accent"
              >
                +
              </button>
            </>
          )}
        </PopoverContent>
      </Popover>

      <DropdownMenu onOpenChange={(open) => open && setOpenedAt(Date.now())}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-7 rounded-full text-muted-foreground"
            aria-label="Message options"
          >
            <ChevronDown className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align={mine ? 'end' : 'start'} className="w-48">
          <DropdownMenuItem onSelect={() => handlers.onReply(message)}>
            <Reply /> Reply
          </DropdownMenuItem>
          {message.type === 'IMAGE' && !message.deletedForEveryone ? (
            <DropdownMenuItem
              onSelect={() => {
                // Zevora AI looks at the picture the question replies to.
                void sendMessage(
                  queryClient,
                  message.conversationId,
                  '@zevora What is in this photo? If it is food, estimate the calories.',
                  { replyToMessageId: message.id },
                );
              }}
            >
              <Sparkles /> Ask Zevora about this photo
            </DropdownMenuItem>
          ) : null}
          {message.body ? (
            <DropdownMenuItem
              onSelect={() => {
                void navigator.clipboard
                  .writeText(message.body ?? '')
                  .then(() => toast.success('Copied'));
              }}
            >
              <Copy /> Copy
            </DropdownMenuItem>
          ) : null}
          {message.attachments.length > 0 ? (
            <DropdownMenuItem
              onSelect={() => message.attachments.forEach((a) => saveAttachment(a))}
            >
              <Download /> Download
            </DropdownMenuItem>
          ) : null}
          {message.type === 'STICKER' || message.attachments[0]?.kind === 'IMAGE' ? (
            <DropdownMenuItem
              onSelect={() => {
                funApi
                  .keepSticker(message.id)
                  .then(() => {
                    toast.success('Added to your stickers');
                    return queryClient.invalidateQueries({ queryKey: ['stickers'] });
                  })
                  .catch((e: unknown) => toast.error(errorMessage(e)));
              }}
            >
              <Sticker /> Add to my stickers
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onSelect={() => handlers.onForward(message)}>
            <Forward /> Forward
          </DropdownMenuItem>
          {canEdit ? (
            <DropdownMenuItem onSelect={() => handlers.onEdit(message)}>
              <Pencil /> Edit
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => remove('me')}>
            <Trash2 /> Delete for me
          </DropdownMenuItem>
          {canDeleteForEveryone ? (
            <DropdownMenuItem variant="destructive" onSelect={() => setConfirmDelete(true)}>
              <Trash2 /> Delete for everyone
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete for everyone?</DialogTitle>
            <DialogDescription>
              This removes the message for everyone in the chat. They will see that it was deleted.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button variant="ghost" onClick={() => setConfirmDelete(false)}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={() => remove('everyone')}>
              Delete for everyone
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
