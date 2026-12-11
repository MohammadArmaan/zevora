'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { LogoMark } from './logo';

/** The mark, gently breathing. `slowHint` explains a long wait (a sleeping free-tier server). */
export function BrandLoader({
  className,
  slowHint = false,
}: {
  className?: string;
  slowHint?: boolean;
}) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!slowHint) return;
    const timer = setTimeout(() => setSlow(true), 5000);
    return () => clearTimeout(timer);
  }, [slowHint]);

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn('flex flex-col items-center justify-center gap-4 p-8', className)}
    >
      <LogoMark className="size-12 animate-pulse" />
      <span className="sr-only">Loading…</span>
      {slow ? (
        <p className="max-w-xs text-center text-sm text-muted-foreground">
          Waking up the server. This can take up to a minute after a quiet spell.
        </p>
      ) : null}
    </div>
  );
}
