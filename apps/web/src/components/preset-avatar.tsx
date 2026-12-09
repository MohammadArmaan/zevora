import { AVATAR_PRESET_COUNT } from '@zevora/contracts';
import { useId, type ReactNode } from 'react';

interface Palette {
  from: string;
  to: string;
  fur: string;
  belly: string;
  dark: string;
  accent: string;
}

/** Six colourways × six characters = 36 built-in avatars, all drawn here (no external art). */
const PALETTES: Palette[] = [
  {
    from: '#1d3fbb',
    to: '#4f7df0',
    fur: '#f2b880',
    belly: '#fff3e2',
    dark: '#1b2340',
    accent: '#e0566b',
  },
  {
    from: '#0f766e',
    to: '#2dd4bf',
    fur: '#d9d4c7',
    belly: '#fffdf7',
    dark: '#12302e',
    accent: '#f59e0b',
  },
  {
    from: '#5b21b6',
    to: '#a78bfa',
    fur: '#e9b0c4',
    belly: '#fff0f5',
    dark: '#2a1a4a',
    accent: '#38bdf8',
  },
  {
    from: '#166534',
    to: '#4ade80',
    fur: '#c98f5a',
    belly: '#fdf1dc',
    dark: '#1c2b1c',
    accent: '#f43f5e',
  },
  {
    from: '#9f1239',
    to: '#fb7185',
    fur: '#8a94a6',
    belly: '#eef1f6',
    dark: '#25203a',
    accent: '#fbbf24',
  },
  {
    from: '#1f2937',
    to: '#64748b',
    fur: '#f4d06f',
    belly: '#fff8e1',
    dark: '#111827',
    accent: '#60a5fa',
  },
];

type Art = (c: Palette) => ReactNode;

const eyes = (c: Palette, y = 54, gap = 9) => (
  <>
    <ellipse cx={50 - gap} cy={y} rx="3.2" ry="4.2" fill={c.dark} />
    <ellipse cx={50 + gap} cy={y} rx="3.2" ry="4.2" fill={c.dark} />
    <circle cx={50 - gap + 1} cy={y - 1.5} r="1" fill="#fff" />
    <circle cx={50 + gap + 1} cy={y - 1.5} r="1" fill="#fff" />
  </>
);

const CHARACTERS: Art[] = [
  // Cat
  (c) => (
    <>
      <polygon points="24,42 28,16 47,31" fill={c.fur} />
      <polygon points="76,42 72,16 53,31" fill={c.fur} />
      <polygon points="30,36 32,24 41,32" fill={c.accent} opacity="0.55" />
      <polygon points="70,36 68,24 59,32" fill={c.accent} opacity="0.55" />
      <circle cx="50" cy="58" r="28" fill={c.fur} />
      {eyes(c, 54, 10)}
      <polygon points="46.5,62 53.5,62 50,66" fill={c.accent} />
      <path
        d="M50 66 q-4 5 -8 2 M50 66 q4 5 8 2"
        stroke={c.dark}
        strokeWidth="1.6"
        fill="none"
        strokeLinecap="round"
      />
      <path
        d="M30 62 l-12 -3 M30 67 l-12 3 M70 62 l12 -3 M70 67 l12 3"
        stroke={c.dark}
        strokeWidth="1.3"
        strokeLinecap="round"
        opacity="0.7"
      />
    </>
  ),
  // Fox
  (c) => (
    <>
      <path d="M18 44 L32 14 L47 32 L53 32 L68 14 L82 44 Q84 78 50 88 Q16 78 18 44Z" fill={c.fur} />
      <path d="M32 60 Q50 94 68 60 Q50 52 32 60Z" fill={c.belly} />
      <path d="M26 40 L32 24 L40 34Z M74 40 L68 24 L60 34Z" fill={c.dark} opacity="0.7" />
      {eyes(c, 50, 11)}
      <circle cx="50" cy="73" r="3.6" fill={c.dark} />
    </>
  ),
  // Bear
  (c) => (
    <>
      <circle cx="28" cy="34" r="11" fill={c.fur} />
      <circle cx="72" cy="34" r="11" fill={c.fur} />
      <circle cx="28" cy="34" r="5.5" fill={c.belly} />
      <circle cx="72" cy="34" r="5.5" fill={c.belly} />
      <circle cx="50" cy="56" r="29" fill={c.fur} />
      <ellipse cx="50" cy="67" rx="13" ry="10" fill={c.belly} />
      {eyes(c, 52, 12)}
      <ellipse cx="50" cy="62" rx="4.5" ry="3.2" fill={c.dark} />
      <path
        d="M50 65 v4 M50 69 q-4 3 -7 0 M50 69 q4 3 7 0"
        stroke={c.dark}
        strokeWidth="1.5"
        fill="none"
        strokeLinecap="round"
      />
    </>
  ),
  // Owl
  (c) => (
    <>
      <path d="M22 40 L24 14 L42 28Z M78 40 L76 14 L58 28Z" fill={c.fur} />
      <ellipse cx="50" cy="58" rx="29" ry="31" fill={c.fur} />
      <ellipse cx="50" cy="68" rx="16" ry="17" fill={c.belly} opacity="0.85" />
      <circle cx="37" cy="50" r="12" fill="#fff" />
      <circle cx="63" cy="50" r="12" fill="#fff" />
      <circle cx="38" cy="51" r="6" fill={c.dark} />
      <circle cx="62" cy="51" r="6" fill={c.dark} />
      <circle cx="40" cy="49" r="1.8" fill="#fff" />
      <circle cx="64" cy="49" r="1.8" fill="#fff" />
      <polygon points="45,60 55,60 50,70" fill={c.accent} />
    </>
  ),
  // Robot
  (c) => (
    <>
      <line x1="50" y1="14" x2="50" y2="30" stroke={c.dark} strokeWidth="3" strokeLinecap="round" />
      <circle cx="50" cy="13" r="5" fill={c.accent} />
      <rect x="22" y="30" width="56" height="48" rx="12" fill={c.fur} />
      <rect x="14" y="46" width="8" height="16" rx="3" fill={c.dark} opacity="0.75" />
      <rect x="78" y="46" width="8" height="16" rx="3" fill={c.dark} opacity="0.75" />
      <rect x="29" y="40" width="42" height="22" rx="8" fill={c.dark} />
      <circle cx="40" cy="51" r="5" fill={c.accent} />
      <circle cx="60" cy="51" r="5" fill={c.accent} />
      <rect x="38" y="67" width="24" height="5" rx="2.5" fill={c.dark} opacity="0.8" />
    </>
  ),
  // Astronaut
  (c) => (
    <>
      <path d="M16 96 Q16 72 50 72 Q84 72 84 96Z" fill={c.belly} />
      <circle cx="50" cy="50" r="31" fill={c.belly} />
      <circle
        cx="50"
        cy="50"
        r="31"
        fill="none"
        stroke={c.dark}
        strokeOpacity="0.15"
        strokeWidth="3"
      />
      <ellipse cx="50" cy="51" rx="23" ry="19" fill={c.dark} />
      <ellipse
        cx="42"
        cy="44"
        rx="8"
        ry="4.5"
        fill="#fff"
        opacity="0.3"
        transform="rotate(-20 42 44)"
      />
      <circle cx="75" cy="24" r="3" fill={c.accent} />
      <path
        d="M22 26 l1.6 4 l4 1.6 l-4 1.6 l-1.6 4 l-1.6 -4 l-4 -1.6 l4 -1.6z"
        fill="#fff"
        opacity="0.85"
      />
    </>
  ),
];

export const presetIds = Array.from(
  { length: AVATAR_PRESET_COUNT },
  (_, i) => `p${String(i + 1).padStart(2, '0')}`,
);

/** Draws one built-in avatar. Fills whatever box it is placed in (the parent rounds it). */
export function PresetAvatarArt({ id, className }: { id: string; className?: string }) {
  const n = Math.min(Math.max(Number(id.slice(1)) || 1, 1), AVATAR_PRESET_COUNT) - 1;
  const palette = PALETTES[Math.floor(n / CHARACTERS.length) % PALETTES.length]!;
  const art = CHARACTERS[n % CHARACTERS.length]!;
  const gradient = useId();
  return (
    <svg viewBox="0 0 100 100" className={className} role="img" aria-label="Avatar">
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={palette.from} />
          <stop offset="1" stopColor={palette.to} />
        </linearGradient>
      </defs>
      <rect width="100" height="100" fill={`url(#${gradient})`} />
      {art(palette)}
    </svg>
  );
}

export const isPresetUrl = (url: string | null | undefined): url is string =>
  !!url && url.startsWith('preset:');
