'use client';

// Adapted from Aceternity UI "Container Scroll Animation" (https://ui.aceternity.com).
import { motion, useReducedMotion, useScroll, useTransform } from 'motion/react';
import { useRef, type ReactNode } from 'react';

/** A screen that tips upright as you scroll to it. */
export function ContainerScroll({ title, children }: { title: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const still = useReducedMotion();
  // 0 when the block enters from below, 1 once it is centred.
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'center center'] });
  const rotateX = useTransform(scrollYProgress, [0, 1], [still ? 0 : 24, 0]);
  const scale = useTransform(scrollYProgress, [0, 1], [still ? 1 : 0.88, 1]);
  const lift = useTransform(scrollYProgress, [0, 1], [still ? 0 : 60, 0]);

  return (
    <div ref={ref} className="px-4 py-20 md:px-12 md:py-28" style={{ perspective: '1200px' }}>
      <motion.div style={{ translateY: lift }} className="mx-auto mb-10 max-w-4xl text-center">
        {title}
      </motion.div>
      <motion.div
        style={{ rotateX, scale }}
        className="mx-auto max-w-5xl rounded-[1.25rem] border border-white/10 bg-neutral-900 p-1.5 shadow-[0_40px_90px_-20px_rgba(15,23,42,0.55)] md:rounded-[2rem] md:p-4"
      >
        <div className="overflow-hidden rounded-xl md:rounded-2xl">{children}</div>
      </motion.div>
    </div>
  );
}
