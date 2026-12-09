'use client';

import { AVATAR_MAX_BYTES, AVATAR_MIME_TYPES } from '@zevora/contracts';
import { Camera, Smile, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { isPresetUrl, PresetAvatarArt, presetIds } from '@/components/preset-avatar';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { errorMessage } from '@/lib/api/errors';
import { cn } from '@/lib/utils';
import { useRemoveAvatar, useUpdateProfile, useUploadAvatar } from '@/features/auth/api';

export function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join('');
}

export function AvatarUploader({ name, url }: { name: string; url: string | null }) {
  const input = useRef<HTMLInputElement>(null);
  const upload = useUploadAvatar();
  const remove = useRemoveAvatar();
  const update = useUpdateProfile();
  const [picking, setPicking] = useState(false);

  const onFile = (file: File | undefined) => {
    if (!file) return;
    // Quick client-side checks for fast feedback; the server re-validates the actual bytes.
    if (!(AVATAR_MIME_TYPES as readonly string[]).includes(file.type)) {
      toast.error('Use a JPEG, PNG or WebP image.');
      return;
    }
    if (file.size > AVATAR_MAX_BYTES) {
      toast.error('Images must be 5 MB or smaller.');
      return;
    }
    upload.mutate(file, {
      onSuccess: () => toast.success('Profile photo updated'),
      onError: (error) => toast.error(errorMessage(error)),
    });
  };

  const choose = (id: string) =>
    update.mutate(
      { avatarPreset: id },
      {
        onSuccess: () => {
          setPicking(false);
          toast.success('Avatar updated');
        },
        onError: (error) => toast.error(errorMessage(error)),
      },
    );

  return (
    <div className="flex items-center gap-4">
      <Avatar className="size-20">
        {isPresetUrl(url) ? (
          <span className="absolute inset-0 overflow-hidden rounded-full">
            <PresetAvatarArt id={url.slice('preset:'.length)} className="size-full" />
          </span>
        ) : url ? (
          <AvatarImage src={url} alt="" />
        ) : null}
        <AvatarFallback className={cn('text-lg', isPresetUrl(url) && 'invisible')}>
          {initials(name)}
        </AvatarFallback>
      </Avatar>
      <div className="flex flex-wrap gap-2">
        <input
          ref={input}
          type="file"
          accept={AVATAR_MIME_TYPES.join(',')}
          className="hidden"
          onChange={(e) => {
            onFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={upload.isPending}
          onClick={() => input.current?.click()}
        >
          <Camera className="size-4" /> {upload.isPending ? 'Uploading…' : 'Upload photo'}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => setPicking(true)}>
          <Smile className="size-4" /> Choose an avatar
        </Button>
        {url ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={remove.isPending}
            onClick={() =>
              remove.mutate(undefined, { onError: (e) => toast.error(errorMessage(e)) })
            }
          >
            <Trash2 className="size-4" /> Remove
          </Button>
        ) : null}
      </div>

      <Dialog open={picking} onOpenChange={setPicking}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Choose an avatar</DialogTitle>
            <DialogDescription>
              Pick one of the built-in avatars. It replaces your uploaded photo.
            </DialogDescription>
          </DialogHeader>
          <ul
            className="grid max-h-[60vh] grid-cols-6 gap-2 overflow-y-auto p-1"
            aria-label="Avatars"
          >
            {presetIds.map((id) => {
              const selected = url === `preset:${id}`;
              return (
                <li key={id}>
                  <button
                    type="button"
                    onClick={() => choose(id)}
                    disabled={update.isPending}
                    aria-label={`Avatar ${Number(id.slice(1))}`}
                    aria-pressed={selected}
                    className={cn(
                      'block aspect-square w-full overflow-hidden rounded-full transition-transform hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring',
                      selected && 'ring-2 ring-primary ring-offset-2 ring-offset-background',
                    )}
                  >
                    <PresetAvatarArt id={id} className="size-full" />
                  </button>
                </li>
              );
            })}
          </ul>
        </DialogContent>
      </Dialog>
    </div>
  );
}
