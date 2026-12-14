'use client';

import type { ChatAppearanceInput, ConversationDto, WallpaperInput } from '@zevora/contracts';
import { ImageUp, RotateCcw } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { AccentPicker, WallpaperPicker } from '@/features/settings/pickers';
import { errorMessage } from '@/lib/api/errors';
import { cn } from '@/lib/utils';
import { wallpaperStyle } from '@/lib/wallpapers';
import { useChatStore } from '@/stores/chat-store';
import { formatLastSeen } from '../format';
import { useSetChatAppearance } from '../api';
import { checkFile, uploadAttachment } from '../media';
import { ContactControls } from './contact-controls';
import { GroupInfo } from './group-info';
import { UserAvatar } from './user-avatar';

const joinedFmt = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

/** Changes how this chat looks for you only. Every choice saves immediately. */
export function ChatAppearanceDialog({
  conversation,
  open,
  onOpenChange,
}: {
  conversation: ConversationDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const save = useSetChatAppearance(conversation.id);
  const picture = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const wallpaper = conversation.appearance?.wallpaper ?? null;
  const accent = conversation.appearance?.accent ?? null;

  // The picker works with inputs; an uploaded picture is shown separately.
  const pickerValue: WallpaperInput | null =
    wallpaper?.kind === 'image' ? null : (wallpaper as WallpaperInput | null);

  // Changes are merged into the latest wanted look and sent one at a time, so two quick clicks
  // (say a colour and then a background) can never overwrite each other with stale values.
  const wanted = useRef<ChatAppearanceInput | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const apply = (next: { wallpaper?: WallpaperInput | null; accent?: typeof accent }) => {
    const base: ChatAppearanceInput = wanted.current ?? {
      wallpaper:
        wallpaper?.kind === 'image'
          ? { kind: 'image', assetId: wallpaper.assetId }
          : (wallpaper as WallpaperInput | null),
      accent,
    };
    const merged: ChatAppearanceInput = {
      wallpaper: next.wallpaper !== undefined ? next.wallpaper : base.wallpaper,
      accent: next.accent !== undefined ? next.accent : base.accent,
    };
    wanted.current = merged;
    queue.current = queue.current.then(() =>
      save.mutateAsync(merged).catch((error: unknown) => toast.error(errorMessage(error))),
    );
    // Once the queue drains, go back to trusting what the server says.
    const mine = queue.current;
    void mine.then(() => {
      if (queue.current === mine) wanted.current = null;
    });
  };

  const onPicture = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) return void toast.error('Choose an image');
    const problem = checkFile(file, 0);
    if (problem) return void toast.error(problem);
    setUploading(true);
    try {
      const asset = await uploadAttachment(conversation.id, file);
      apply({ wallpaper: { kind: 'image', assetId: asset.id } });
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setUploading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Chat appearance</DialogTitle>
          <DialogDescription>
            Only you see this. Other people in the chat keep their own look.
          </DialogDescription>
        </DialogHeader>

        <div
          aria-label="Preview"
          className="grid h-24 place-items-end rounded-2xl border p-3"
          data-accent={accent ?? undefined}
          style={wallpaperStyle(wallpaper)}
        >
          <span className="rounded-2xl rounded-br-md bg-brand px-3.5 py-2 text-sm text-white">
            Your messages look like this
          </span>
        </div>

        <div className="grid gap-2">
          <p className="text-sm font-medium">Colour of your messages</p>
          <AccentPicker value={accent} allowDefault onChange={(next) => apply({ accent: next })} />
        </div>

        <WallpaperPicker value={pickerValue} onChange={(next) => apply({ wallpaper: next })} />

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={picture}
            type="file"
            accept="image/*"
            hidden
            aria-label="Choose a background picture"
            onChange={(e) => {
              void onPicture(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={uploading}
            onClick={() => picture.current?.click()}
          >
            <ImageUp /> {uploading ? 'Uploading…' : 'Use my own picture'}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!conversation.appearance}
            onClick={() => apply({ wallpaper: null, accent: null })}
          >
            <RotateCcw /> Reset to app look
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Who is on the other side: name, username, motto and bio (or the member list for groups). */
export function ChatInfoDialog({
  conversation,
  open,
  onOpenChange,
}: {
  conversation: ConversationDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const peer = conversation.peer;
  const presence = useChatStore((st) => (peer ? st.presence[peer.id] : undefined));
  const online = presence?.state === 'online';
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="sr-only">{peer ? 'Contact info' : 'Group info'}</DialogTitle>
          <DialogDescription className="sr-only">Details about this chat</DialogDescription>
        </DialogHeader>
        {peer ? (
          <div className="grid justify-items-center gap-1 text-center">
            <UserAvatar
              name={peer.displayName}
              seed={peer.id}
              url={peer.avatarUrl}
              size="lg"
              className="[&>span]:size-20"
            />
            <h3 className="mt-2 font-display text-xl font-bold">{peer.displayName}</h3>
            {peer.username ? (
              <p className="text-sm text-muted-foreground">@{peer.username}</p>
            ) : null}
            <p
              className={cn(
                'mt-1 flex items-center gap-1.5 text-sm font-medium',
                online ? 'text-emerald-600 dark:text-emerald-400' : 'text-muted-foreground',
              )}
            >
              <span
                aria-hidden
                className={cn(
                  'size-2 rounded-full',
                  online ? 'bg-emerald-500' : 'bg-muted-foreground/50',
                )}
              />
              {online ? 'Online now' : formatLastSeen(presence?.lastSeenAt)}
            </p>
            {peer.motto ? <p className="mt-3 text-sm font-medium italic">“{peer.motto}”</p> : null}
            <dl className="mt-3 grid w-full gap-2 rounded-2xl border bg-muted/40 p-3 text-left text-sm">
              <div>
                <dt className="text-xs font-semibold text-muted-foreground">About</dt>
                <dd>{peer.about || 'Hey there! I am using Zevora.'}</dd>
              </div>
              {peer.memberSince ? (
                <div>
                  <dt className="text-xs font-semibold text-muted-foreground">On Zevora since</dt>
                  <dd>{joinedFmt.format(new Date(peer.memberSince))}</dd>
                </div>
              ) : null}
            </dl>
            {conversation.contact?.alias ? (
              <p className="text-xs text-muted-foreground">
                Their name: {conversation.contact.realName}
              </p>
            ) : null}
            <div className="mt-4 w-full">
              <ContactControls key={conversation.id} conversation={conversation} />
            </div>
          </div>
        ) : (
          <GroupInfo conversation={conversation} />
        )}
      </DialogContent>
    </Dialog>
  );
}
