import type {
  Accent,
  ChatAppearanceDto,
  Preferences,
  WallpaperDto,
  WallpaperInput,
} from '@zevora/contracts';
import type { CSSProperties } from 'react';

export interface WallpaperPreset {
  id: string;
  label: string;
  /** A CSS background. Quiet by design: message bubbles stay readable on every one of these. */
  css: string;
}

const dots = (color: string) => `radial-gradient(${color} 1px, transparent 1.2px) 0 0 / 18px 18px`;
const lines = (color: string) =>
  `repeating-linear-gradient(135deg, ${color} 0 1px, transparent 1px 14px)`;

export const WALLPAPER_PRESETS: WallpaperPreset[] = [
  {
    id: 'dusk',
    label: 'Dusk',
    css: 'linear-gradient(160deg, #1e2a5a 0%, #3b2f66 55%, #5b3a6b 100%)',
  },
  {
    id: 'ocean',
    label: 'Ocean',
    css: 'linear-gradient(165deg, #0b3a5b 0%, #1c6b8a 60%, #2a8a9a 100%)',
  },
  {
    id: 'forest',
    label: 'Forest',
    css: 'linear-gradient(160deg, #123524 0%, #1f5a3a 60%, #3a7a4e 100%)',
  },
  {
    id: 'ember',
    label: 'Ember',
    css: 'linear-gradient(160deg, #4a1d28 0%, #7a2d3a 55%, #a2493f 100%)',
  },
  {
    id: 'slate',
    label: 'Slate',
    css: 'linear-gradient(160deg, #1f2733 0%, #2d3949 60%, #3f4d60 100%)',
  },
  { id: 'sand', label: 'Sand', css: 'linear-gradient(160deg, #efe6d6 0%, #e4d5bb 100%)' },
  { id: 'mist', label: 'Mist', css: 'linear-gradient(160deg, #e6edf7 0%, #d5e0f0 100%)' },
  { id: 'blush', label: 'Blush', css: 'linear-gradient(160deg, #f6e3e8 0%, #efd0da 100%)' },
  { id: 'paper', label: 'Paper dots', css: `${dots('rgba(80,100,140,0.28)')}, #f3f5fa` },
  { id: 'ink', label: 'Ink dots', css: `${dots('rgba(160,180,230,0.22)')}, #141a29` },
  { id: 'stripe', label: 'Fine lines', css: `${lines('rgba(90,110,160,0.14)')}, #eef1f8` },
  { id: 'night-lines', label: 'Night lines', css: `${lines('rgba(150,170,230,0.1)')}, #10151f` },
];

export const WALLPAPER_COLORS = [
  '#0f172a',
  '#1e3a8a',
  '#134e4a',
  '#14532d',
  '#4c1d95',
  '#7f1d1d',
  '#e2e8f0',
  '#dbeafe',
  '#d1fae5',
  '#fef3c7',
  '#fce7f3',
  '#ede9fe',
];

export function wallpaperStyle(wallpaper: WallpaperDto | WallpaperInput | null): CSSProperties {
  if (!wallpaper) return {};
  if (wallpaper.kind === 'color') return { background: wallpaper.value };
  if (wallpaper.kind === 'preset') {
    const preset = WALLPAPER_PRESETS.find((p) => p.id === wallpaper.id);
    return preset ? { background: preset.css } : {};
  }
  if ('url' in wallpaper) {
    return {
      backgroundImage: `url("${wallpaper.url}")`,
      backgroundSize: 'cover',
      backgroundPosition: 'center',
    };
  }
  return {};
}

/** This chat's own look if it has one, otherwise the person's app-wide defaults. */
export function resolveChatLook(
  appearance: ChatAppearanceDto | null | undefined,
  preferences: Pick<Preferences, 'defaultWallpaper'> | undefined,
): { style: CSSProperties; accent: Accent | undefined; hasWallpaper: boolean } {
  const wallpaper = appearance?.wallpaper ?? preferences?.defaultWallpaper ?? null;
  return {
    style: wallpaperStyle(wallpaper),
    accent: appearance?.accent ?? undefined,
    hasWallpaper: !!wallpaper,
  };
}
