'use client';

import type { Preferences } from '@zevora/contracts';
import { useEffect } from 'react';
import { useMe } from '@/features/auth/api';

export const LOOK_STORAGE_KEY = 'zv-look';

/**
 * Runs before React hydrates so the saved accent and text size show on the very first paint,
 * instead of flashing the defaults. Mirrors `applyLook` below.
 */
export const LOOK_BOOT_SCRIPT = `try{var l=JSON.parse(localStorage.getItem('${LOOK_STORAGE_KEY}')||'null');if(l){var d=document.documentElement;if(l.accent&&l.accent!=='ultramarine')d.dataset.accent=l.accent;if(l.fontSize&&l.fontSize!=='md')d.dataset.font=l.fontSize;if(l.density==='compact')d.dataset.density='compact';if(l.reduceMotion)d.dataset.motion='reduce'}}catch(e){}`;

export function applyLook(
  preferences: Pick<Preferences, 'accent' | 'fontSize' | 'density' | 'reduceMotion'>,
) {
  const root = document.documentElement;
  const set = (name: string, value: string | null) =>
    value === null ? delete root.dataset[name] : (root.dataset[name] = value);
  set('accent', preferences.accent === 'ultramarine' ? null : preferences.accent);
  set('font', preferences.fontSize === 'md' ? null : preferences.fontSize);
  set('density', preferences.density === 'compact' ? 'compact' : null);
  set('motion', preferences.reduceMotion ? 'reduce' : null);
}

/** Keeps the page in step with the signed-in person's saved preferences. */
export function LookApplier() {
  const preferences = useMe().data?.profile.preferences;
  useEffect(() => {
    if (!preferences) return;
    applyLook(preferences);
    try {
      const { accent, fontSize, density, reduceMotion } = preferences;
      localStorage.setItem(
        LOOK_STORAGE_KEY,
        JSON.stringify({ accent, fontSize, density, reduceMotion }),
      );
    } catch {
      // Storage can be blocked; the saved preferences still apply once they load.
    }
  }, [preferences]);
  return null;
}
