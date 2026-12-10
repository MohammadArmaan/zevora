'use client';

// Adapted from Aceternity UI "Spotlight New" (https://ui.aceternity.com).
import { motion } from 'motion/react';

const beam = (alpha: number) =>
  `radial-gradient(50% 50% at 50% 50%, hsla(215,100%,60%,${alpha}) 0, hsla(215,100%,55%,${alpha / 4}) 70%, transparent 100%)`;

/** Two soft beams that sway from the top corners. */
export function Spotlight() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
      {(['left', 'right'] as const).map((side) => {
        const turn = side === 'left' ? -45 : 45;
        return (
          <motion.div
            key={side}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, x: side === 'left' ? [0, 90, 0] : [0, -90, 0] }}
            transition={{
              opacity: { duration: 1.5 },
              x: { duration: 7, repeat: Infinity, ease: 'easeInOut' },
            }}
            className={`absolute top-0 ${side === 'left' ? 'left-0' : 'right-0'}`}
          >
            <div
              className={`absolute top-0 h-[80rem] w-[35rem] ${side === 'left' ? 'left-0' : 'right-0'}`}
              style={{
                transform: `translateY(-350px) rotate(${turn}deg)`,
                background: beam(0.22),
              }}
            />
          </motion.div>
        );
      })}
    </div>
  );
}
