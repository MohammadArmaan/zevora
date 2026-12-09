import type { Accent } from '@zevora/contracts';

/** Swatch colours for the pickers (the real theme values live in globals.css). */
export const ACCENT_SWATCHES: Record<Accent, { label: string; hex: string }> = {
  ultramarine: { label: 'Ultramarine', hex: '#3d4fe0' },
  azure: { label: 'Azure', hex: '#2f7fd6' },
  teal: { label: 'Teal', hex: '#14a39a' },
  emerald: { label: 'Emerald', hex: '#1f9d55' },
  violet: { label: 'Violet', hex: '#7a4fe0' },
  rose: { label: 'Rose', hex: '#d6456f' },
  crimson: { label: 'Crimson', hex: '#c93636' },
  amber: { label: 'Amber', hex: '#d08a12' },
  graphite: { label: 'Graphite', hex: '#566074' },
};
