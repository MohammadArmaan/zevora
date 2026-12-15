'use client';

import type { Preferences } from '@zevora/contracts';
import { useTheme } from 'next-themes';
import { toast } from 'sonner';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useMe, useUpdatePreferences } from '@/features/auth/api';
import { errorMessage } from '@/lib/api/errors';
import { cn } from '@/lib/utils';
import { wallpaperStyle } from '@/lib/wallpapers';
import { AccentPicker, WallpaperPicker } from './pickers';
import { disablePush, enablePush } from '@/features/chat/push';

/** Saves one or more preferences right away (no Save button), with an error toast on failure. */
function useSavePreferences() {
  const update = useUpdatePreferences();
  return (patch: Partial<Preferences>) =>
    update.mutate(patch, { onError: (error) => toast.error(errorMessage(error)) });
}

function Row({
  id,
  title,
  hint,
  children,
}: {
  id?: string;
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-6 py-3">
      <div className="min-w-0">
        <Label htmlFor={id} className="text-sm font-medium">
          {title}
        </Label>
        {hint ? <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p> : null}
      </div>
      {children}
    </div>
  );
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-xl bg-muted p-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            'rounded-lg px-3 py-1.5 text-sm font-medium transition-colors',
            value === option.value
              ? 'bg-background text-foreground shadow-sm'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function PreferenceSwitch({
  id,
  title,
  hint,
  checked,
  onChange,
}: {
  id: string;
  title: string;
  hint?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <Row id={id} title={title} {...(hint ? { hint } : {})}>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </Row>
  );
}

export function AppearancePanel() {
  const prefs = useMe().data!.profile.preferences;
  const save = useSavePreferences();
  const { theme, setTheme } = useTheme();

  return (
    <div className="grid gap-8">
      <section className="divide-y">
        <Row title="Theme" hint="Follows your device unless you pick one.">
          <Segmented
            label="Theme"
            value={(theme as 'light' | 'dark' | 'system' | undefined) ?? 'system'}
            options={[
              { value: 'light', label: 'Light' },
              { value: 'dark', label: 'Dark' },
              { value: 'system', label: 'System' },
            ]}
            onChange={setTheme}
          />
        </Row>
        <Row title="Text size">
          <Segmented
            label="Text size"
            value={prefs.fontSize}
            options={[
              { value: 'sm', label: 'Small' },
              { value: 'md', label: 'Default' },
              { value: 'lg', label: 'Large' },
            ]}
            onChange={(fontSize) => save({ fontSize })}
          />
        </Row>
        <Row title="Message spacing">
          <Segmented
            label="Message spacing"
            value={prefs.density}
            options={[
              { value: 'comfortable', label: 'Comfortable' },
              { value: 'compact', label: 'Compact' },
            ]}
            onChange={(density) => save({ density })}
          />
        </Row>
        <PreferenceSwitch
          id="reduce-motion"
          title="Reduce motion"
          hint="Turns off animations and transitions."
          checked={prefs.reduceMotion}
          onChange={(reduceMotion) => save({ reduceMotion })}
        />
      </section>

      <section className="grid gap-3">
        <div>
          <h2 className="font-medium">Accent colour</h2>
          <p className="text-sm text-muted-foreground">
            Used across the app. You can still give any single chat its own colour.
          </p>
        </div>
        <AccentPicker value={prefs.accent} onChange={(accent) => accent && save({ accent })} />
      </section>

      <section className="grid gap-3">
        <div>
          <h2 className="font-medium">Default chat background</h2>
          <p className="text-sm text-muted-foreground">
            For every chat that does not have its own background.
          </p>
        </div>
        <div
          aria-label="Background preview"
          className="grid h-28 place-items-end rounded-2xl border p-3"
          style={wallpaperStyle(prefs.defaultWallpaper)}
        >
          <span className="rounded-2xl rounded-br-md bg-brand px-3.5 py-2 text-sm text-white">
            This is how your messages look
          </span>
        </div>
        <WallpaperPicker
          value={prefs.defaultWallpaper}
          onChange={(w) => save({ defaultWallpaper: w?.kind === 'image' ? null : w })}
        />
      </section>
    </div>
  );
}

export function ChatsPanel() {
  const prefs = useMe().data!.profile.preferences;
  const save = useSavePreferences();
  return (
    <section className="divide-y">
      <Row
        title="Zevora AI attitude"
        hint="How it talks when you call @zevora or ask for help. Messages it reads are sent to Groq."
      >
        <Segmented
          label="Zevora AI attitude"
          value={prefs.aiTone}
          options={[
            { value: 'roast', label: 'Roast me' },
            { value: 'chill', label: 'Chill' },
          ]}
          onChange={(aiTone) => save({ aiTone })}
        />
      </Row>
      <PreferenceSwitch
        id="enter-send"
        title="Enter sends the message"
        hint="When off, Enter adds a new line and you send with the button or Ctrl/⌘ + Enter."
        checked={prefs.enterToSend}
        onChange={(enterToSend) => save({ enterToSend })}
      />
      <PreferenceSwitch
        id="link-previews"
        title="Show link previews"
        hint="Title, description and picture under messages that contain a link."
        checked={prefs.linkPreviews}
        onChange={(linkPreviews) => save({ linkPreviews })}
      />
    </section>
  );
}

export function NotificationsPanel() {
  const prefs = useMe().data!.profile.preferences;
  const save = useSavePreferences();

  const toggleDesktop = async (on: boolean) => {
    if (!on) {
      save({ desktopNotifications: false });
      return void disablePush().catch(() => undefined);
    }
    if (typeof Notification === 'undefined') {
      return void toast.error('This browser does not support notifications');
    }
    const permission =
      Notification.permission === 'default'
        ? await Notification.requestPermission()
        : Notification.permission;
    if (permission !== 'granted') {
      return void toast.error('Notifications are blocked. Allow them in your browser settings.');
    }
    save({ desktopNotifications: true });
    void enablePush()
      .then(() => toast.success('Calls and messages will alert you even when Zevora is closed.'))
      .catch((error: unknown) =>
        toast.error(
          error instanceof Error && error.message
            ? error.message
            : 'Alerts will only show while Zevora is open on this device.',
        ),
      );
  };

  return (
    <section className="divide-y">
      <PreferenceSwitch
        id="sounds"
        title="Message sounds"
        hint="A soft sound for new messages in chats you are not looking at."
        checked={prefs.messageSounds}
        onChange={(messageSounds) => save({ messageSounds })}
      />
      <PreferenceSwitch
        id="desktop"
        title="Notifications"
        hint="Alerts for new messages and incoming calls when Zevora is in the background or closed. Turn this on for each device you use."
        checked={prefs.desktopNotifications}
        onChange={(on) => void toggleDesktop(on)}
      />
      <PreferenceSwitch
        id="preview"
        title="Show message text in notifications"
        hint="When off, notifications only say who wrote."
        checked={prefs.notificationPreview}
        onChange={(notificationPreview) => save({ notificationPreview })}
      />
      <PreferenceSwitch
        id="email"
        title="Email me about unread messages"
        hint="At most one short email every few minutes while you are away. It names who wrote and how many, never the message."
        checked={prefs.emailNotifications}
        onChange={(emailNotifications) => save({ emailNotifications })}
      />
    </section>
  );
}
