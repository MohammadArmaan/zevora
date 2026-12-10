// Adapted from Aceternity UI "Bento Grid" (https://ui.aceternity.com).
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export function BentoGrid({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto grid max-w-6xl grid-cols-1 gap-4 md:auto-rows-[19rem] md:grid-cols-3">
      {children}
    </div>
  );
}

export function BentoItem({
  title,
  description,
  icon,
  header,
  className,
}: {
  title: string;
  description: string;
  icon: ReactNode;
  header: ReactNode;
  className?: string;
}) {
  return (
    <article
      className={cn(
        'group/bento glass flex min-h-64 flex-col gap-3 overflow-hidden rounded-3xl p-4 transition-shadow duration-200 hover:shadow-xl',
        className,
      )}
    >
      <div className="relative min-h-0 flex-1 overflow-hidden rounded-2xl">{header}</div>
      <div className="transition-transform duration-200 group-hover/bento:translate-x-1.5">
        <h3 className="flex items-center gap-2 font-display text-xl font-bold">
          {icon}
          {title}
        </h3>
        <p className="mt-1 text-sm text-muted-foreground">{description}</p>
      </div>
    </article>
  );
}
