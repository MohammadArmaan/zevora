'use client';

import { ACCENTS, type Accent, type WallpaperInput } from '@zevora/contracts';
import { Check } from 'lucide-react';
import { ACCENT_SWATCHES } from '@/lib/accents';
import { cn } from '@/lib/utils';
import { WALLPAPER_COLORS, WALLPAPER_PRESETS, wallpaperStyle } from '@/lib/wallpapers';

/** Accent colour choices. `allowDefault` adds "Use app colour" for per-chat overrides. */
export function AccentPicker({
  value,
  onChange,
  allowDefault,
}: {
  value: Accent | null;
  onChange: (accent: Accent | null) => void;
  allowDefault?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label="Accent colour" className="flex flex-wrap gap-2.5">
      {allowDefault ? (
        <button
          type="button"
          role="radio"
          aria-checked={value === null}
          onClick={() => onChange(null)}
          className={cn(
            'rounded-full border px-3 py-1.5 text-xs font-medium',
            value === null ? 'border-primary bg-primary/10 text-primary' : 'text-muted-foreground',
          )}
        >
          App colour
        </button>
      ) : null}
      {ACCENTS.map((accent) => (
        <button
          key={accent}
          type="button"
          role="radio"
          aria-checked={value === accent}
          aria-label={ACCENT_SWATCHES[accent].label}
          title={ACCENT_SWATCHES[accent].label}
          onClick={() => onChange(accent)}
          className={cn(
            'grid size-9 place-items-center rounded-full ring-offset-2 ring-offset-background transition-transform hover:scale-105',
            value === accent && 'ring-2 ring-foreground/70',
          )}
          style={{ background: ACCENT_SWATCHES[accent].hex }}
        >
          {value === accent ? <Check className="size-4 text-white" /> : null}
        </button>
      ))}
    </div>
  );
}

const sameWallpaper = (a: WallpaperInput | null, b: WallpaperInput) =>
  a?.kind === b.kind &&
  ((a.kind === 'preset' && b.kind === 'preset' && a.id === b.id) ||
    (a.kind === 'color' && b.kind === 'color' && a.value.toLowerCase() === b.value.toLowerCase()));

/** Built-in designs and flat colours for a chat background. Pictures are handled by the caller. */
export function WallpaperPicker({
  value,
  onChange,
}: {
  value: WallpaperInput | null;
  onChange: (wallpaper: WallpaperInput | null) => void;
}) {
  return (
    <div className="grid gap-4">
      <div>
        <p className="mb-2 text-sm font-medium">Designs</p>
        <ul className="grid grid-cols-4 gap-2 sm:grid-cols-6" aria-label="Background designs">
          <li>
            <button
              type="button"
              aria-pressed={value === null}
              onClick={() => onChange(null)}
              className={cn(
                'grid aspect-[3/4] w-full place-items-center rounded-xl border text-xs text-muted-foreground',
                value === null && 'ring-2 ring-primary',
              )}
            >
              None
            </button>
          </li>
          {WALLPAPER_PRESETS.map((preset) => {
            const wallpaper: WallpaperInput = { kind: 'preset', id: preset.id };
            return (
              <li key={preset.id}>
                <button
                  type="button"
                  aria-label={preset.label}
                  aria-pressed={sameWallpaper(value, wallpaper)}
                  title={preset.label}
                  onClick={() => onChange(wallpaper)}
                  className={cn(
                    'block aspect-[3/4] w-full rounded-xl border',
                    sameWallpaper(value, wallpaper) && 'ring-2 ring-primary',
                  )}
                  style={wallpaperStyle(wallpaper)}
                />
              </li>
            );
          })}
        </ul>
      </div>
      <div>
        <p className="mb-2 text-sm font-medium">Colours</p>
        <div className="flex flex-wrap items-center gap-2">
          {WALLPAPER_COLORS.map((color) => {
            const wallpaper: WallpaperInput = { kind: 'color', value: color };
            return (
              <button
                key={color}
                type="button"
                aria-label={`Colour ${color}`}
                aria-pressed={sameWallpaper(value, wallpaper)}
                onClick={() => onChange(wallpaper)}
                className={cn(
                  'size-8 rounded-full border',
                  sameWallpaper(value, wallpaper) &&
                    'ring-2 ring-primary ring-offset-2 ring-offset-background',
                )}
                style={{ background: color }}
              />
            );
          })}
          <label className="flex cursor-pointer items-center gap-2 text-sm text-muted-foreground">
            <input
              type="color"
              aria-label="Custom colour"
              value={value?.kind === 'color' ? value.value : '#1e3a8a'}
              onChange={(e) => onChange({ kind: 'color', value: e.target.value })}
              className="size-8 cursor-pointer rounded-full border bg-transparent p-0"
            />
            Custom
          </label>
        </div>
      </div>
    </div>
  );
}
