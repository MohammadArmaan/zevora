'use client';

// Adapted from Aceternity UI "3D Card Effect" (https://ui.aceternity.com).
import { useRef, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * Tilts towards the pointer; anything inside with `card-lift` floats above the surface.
 * Touch screens and reduced-motion users get a still card.
 */
export function Card3D({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const tilt = (x: number, y: number) => {
    if (ref.current) ref.current.style.transform = `rotateY(${x}deg) rotateX(${y}deg)`;
  };
  return (
    <div style={{ perspective: '1000px' }} className="group/card">
      <div
        ref={ref}
        onPointerMove={(e) => {
          if (e.pointerType !== 'mouse') return;
          if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
          const box = e.currentTarget.getBoundingClientRect();
          tilt(
            (e.clientX - box.left - box.width / 2) / 18,
            -(e.clientY - box.top - box.height / 2) / 28,
          );
        }}
        onPointerLeave={() => tilt(0, 0)}
        className={cn(
          'transition-transform duration-200 ease-out [transform-style:preserve-3d] [&_.card-lift]:transition-transform [&_.card-lift]:duration-300 group-hover/card:[&_.card-lift]:[transform:translateZ(50px)]',
          className,
        )}
      >
        {children}
      </div>
    </div>
  );
}
