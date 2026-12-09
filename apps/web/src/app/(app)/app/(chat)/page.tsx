'use client';

import { MessageCircleHeart } from 'lucide-react';
import { RequireAuth } from '@/features/auth/guards';
import { useMe } from '@/features/auth/api';

function Empty() {
  const me = useMe().data;
  return (
    <div className="relative grid h-full place-items-center overflow-hidden p-8 text-center">
      <div className="animate-float absolute top-1/4 left-1/4 size-40 rounded-full bg-brand opacity-20 blur-3xl" />
      <div className="relative max-w-sm">
        <div className="cut-corner bg-brand mx-auto mb-6 grid size-20 place-items-center text-white">
          <MessageCircleHeart className="size-9" />
        </div>
        <h2 className="font-display text-3xl font-bold">
          Hey {me?.profile.displayName.split(' ')[0] ?? 'there'},{' '}
          <span className="text-gradient">say something.</span>
        </h2>
        <p className="mt-2 text-muted-foreground">
          Pick a chat on the left, or start a new one with someone&apos;s exact username.
        </p>
        {me ? (
          <p className="mt-4 text-sm text-muted-foreground">
            Your username: <b className="text-foreground">@{me.username}</b>
          </p>
        ) : null}
      </div>
    </div>
  );
}

export default function Page() {
  return (
    <RequireAuth>
      <Empty />
    </RequireAuth>
  );
}
