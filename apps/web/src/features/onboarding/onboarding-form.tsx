'use client';

import { usernameSchema, type MeDto } from '@zevora/contracts';
import { Check, Loader2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { FormField } from '@/components/form-field';
import { Button } from '@/components/ui/button';
import { ApiError, errorMessage } from '@/lib/api/errors';
import { checkUsername, useSetUsername, useUpdateSettings } from '@/features/auth/api';
import { AvatarUploader } from '@/features/settings/avatar-uploader';

type Availability =
  { state: 'idle' | 'checking' } | { state: 'ok' } | { state: 'bad'; reason: string };
type Remote = { username: string; available: boolean; reason?: string | undefined };

/** Local rules are checked synchronously; availability is checked remotely (debounced). */
function useUsernameAvailability(value: string): Availability {
  const local = value ? usernameSchema.safeParse(value) : null;
  const candidate = local?.success ? local.data : null;
  const [remote, setRemote] = useState<Remote | null>(null);

  useEffect(() => {
    if (!candidate) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      checkUsername(candidate, controller.signal)
        .then((r) => setRemote({ username: candidate, available: r.available, reason: r.reason }))
        .catch(() => undefined);
    }, 350);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [candidate]);

  if (!local) return { state: 'idle' };
  if (!local.success)
    return { state: 'bad', reason: local.error.issues[0]?.message ?? 'Invalid username' };
  // Ignore stale answers for a previous value.
  if (remote?.username !== candidate) return { state: 'checking' };
  return remote.available
    ? { state: 'ok' }
    : { state: 'bad', reason: remote.reason ?? 'Unavailable' };
}

export function OnboardingForm({ me }: { me: MeDto }) {
  const router = useRouter();
  const [username, setUsername] = useState('');
  const availability = useUsernameAvailability(username.trim());
  const claim = useSetUsername();
  const settings = useUpdateSettings();
  const [error, setError] = useState<string>();

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(undefined);
    try {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (timezone && timezone !== me.timezone) await settings.mutateAsync({ timezone });
      await claim.mutateAsync(username.trim());
      router.replace('/app');
    } catch (e) {
      setError(
        e instanceof ApiError && e.code === 'CONFLICT'
          ? 'That username was just taken. Try another.'
          : errorMessage(e),
      );
    }
  };

  const status =
    availability.state === 'checking' ? (
      <span className="inline-flex items-center gap-1">
        <Loader2 className="size-3 animate-spin" /> Checking…
      </span>
    ) : availability.state === 'ok' ? (
      <span className="inline-flex items-center gap-1 text-emerald-600">
        <Check className="size-3" /> Available
      </span>
    ) : (
      'Letters, numbers, dots and underscores. People can find you by it.'
    );

  return (
    <form onSubmit={(e) => void submit(e)} className="grid gap-6">
      <AvatarUploader name={me.profile.displayName} url={me.profile.avatarUrl} />
      <FormField
        label="Choose a username"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        value={username}
        onChange={(e) => setUsername(e.target.value)}
        error={availability.state === 'bad' ? availability.reason : error}
        hint={status}
      />
      <Button type="submit" disabled={availability.state !== 'ok' || claim.isPending}>
        {claim.isPending ? 'Saving…' : 'Continue'}
      </Button>
    </form>
  );
}
