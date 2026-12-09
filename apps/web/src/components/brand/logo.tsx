import Link from 'next/link';
import { cn } from '@/lib/utils';

/** The Zevora mark: a notched speech bubble in the brand gradient. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn('size-8', className)} aria-hidden>
      <defs>
        <linearGradient id="zv-mark" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--brand-violet)" />
          <stop offset="0.6" stopColor="var(--brand-red)" />
          <stop offset="1" stopColor="var(--brand-orange)" />
        </linearGradient>
      </defs>
      <path
        d="M6 3h20a3 3 0 0 1 3 3v14a3 3 0 0 1-3 3H15l-6 6v-6H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3Z"
        fill="url(#zv-mark)"
      />
      <path
        d="M10.5 9.5h11l-8.5 9h8.5"
        fill="none"
        stroke="white"
        strokeWidth="2.4"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function Logo({ className, href = '/' }: { className?: string; href?: string }) {
  return (
    <Link href={href} className={cn('inline-flex items-center gap-2.5', className)}>
      <LogoMark />
      <span className="font-display text-xl font-bold tracking-tight">Zevora</span>
    </Link>
  );
}
