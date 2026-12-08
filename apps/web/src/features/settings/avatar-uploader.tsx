'use client';

import { AVATAR_MAX_BYTES, AVATAR_MIME_TYPES } from '@zevora/contracts';
import { Camera, Trash2 } from 'lucide-react';
import { useRef } from 'react';
import { toast } from 'sonner';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/api/errors';
import { useRemoveAvatar, useUploadAvatar } from '@/features/auth/api';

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

  return (
    <div className="flex items-center gap-4">
      <Avatar className="size-20">
        {url ? <AvatarImage src={url} alt="" /> : null}
        <AvatarFallback className="text-lg">{initials(name)}</AvatarFallback>
      </Avatar>
      <div className="flex gap-2">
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
          <Camera className="size-4" />{' '}
          {upload.isPending ? 'Uploading…' : url ? 'Change photo' : 'Add photo'}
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
    </div>
  );
}
