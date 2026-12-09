'use client';

import { useTheme } from 'next-themes';
import dynamic from 'next/dynamic';
import { EmojiStyle, Theme, type EmojiClickData } from 'emoji-picker-react';

// The picker is large, so it only loads the first time someone opens it.
const Picker = dynamic(() => import('emoji-picker-react'), {
  ssr: false,
  loading: () => (
    <div className="grid h-[380px] w-[320px] place-items-center text-sm text-muted-foreground">
      Loading…
    </div>
  ),
});

export function EmojiPicker({ onPick }: { onPick: (emoji: string) => void }) {
  const { resolvedTheme } = useTheme();
  return (
    <Picker
      theme={resolvedTheme === 'dark' ? Theme.DARK : Theme.LIGHT}
      width={320}
      height={380}
      // Native emoji: no images fetched from a third-party CDN.
      emojiStyle={EmojiStyle.NATIVE}
      lazyLoadEmojis
      skinTonesDisabled
      previewConfig={{ showPreview: false }}
      onEmojiClick={(data: EmojiClickData) => onPick(data.emoji)}
    />
  );
}
