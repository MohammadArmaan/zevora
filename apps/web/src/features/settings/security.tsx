'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { passwordSchema, type MeDto, type SessionDto } from '@zevora/contracts';
import { Laptop, Smartphone } from 'lucide-react';
import Link from 'next/link';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { PasswordField } from '@/components/form-field';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiError, errorMessage } from '@/lib/api/errors';
import {
  useChangePassword,
  useRevokeOtherSessions,
  useRevokeSession,
  useSessions,
} from '@/features/auth/api';

const schema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password'),
    newPassword: passwordSchema,
    confirm: z.string(),
  })
  .refine((v) => v.newPassword === v.confirm, {
    path: ['confirm'],
    message: 'Passwords do not match',
  });

export function ChangePasswordForm({ me }: { me: MeDto }) {
  const change = useChangePassword();
  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { currentPassword: '', newPassword: '', confirm: '' },
  });
  const { errors } = form.formState;

  if (!me.hasPassword) {
    return (
      <p className="text-sm text-muted-foreground">
        You sign in with Google. To also sign in with a password,{' '}
        <Link href="/forgot-password" className="underline underline-offset-4">
          set one via email
        </Link>
        .
      </p>
    );
  }

  const onSubmit = form.handleSubmit(async ({ currentPassword, newPassword }) => {
    try {
      await change.mutateAsync({ currentPassword, newPassword });
      form.reset();
      toast.success('Password changed. Other devices were signed out.');
    } catch (error) {
      if (error instanceof ApiError && error.code === 'INVALID_CREDENTIALS') {
        form.setError('currentPassword', { message: error.message });
      } else toast.error(errorMessage(error));
    }
  });

  return (
    <form onSubmit={onSubmit} className="grid max-w-sm gap-4" noValidate>
      <PasswordField
        label="Current password"
        autoComplete="current-password"
        error={errors.currentPassword?.message}
        {...form.register('currentPassword')}
      />
      <PasswordField
        label="New password"
        autoComplete="new-password"
        error={errors.newPassword?.message}
        {...form.register('newPassword')}
      />
      <PasswordField
        label="Confirm new password"
        autoComplete="new-password"
        error={errors.confirm?.message}
        {...form.register('confirm')}
      />
      <div>
        <Button type="submit" disabled={change.isPending}>
          {change.isPending ? 'Updating…' : 'Change password'}
        </Button>
      </div>
    </form>
  );
}

function describeDevice(session: SessionDto): string {
  const ua = session.device.userAgent ?? '';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Chrome\//.test(ua)
      ? 'Chrome'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Browser';
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /Mac OS X/.test(ua)
      ? 'macOS'
      : /Android/.test(ua)
        ? 'Android'
        : /iPhone|iPad/.test(ua)
          ? 'iOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : '';
  return session.device.label ?? [browser, os && `on ${os}`].filter(Boolean).join(' ');
}

const timeAgo = (iso: string) => {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return new Date(iso).toLocaleDateString();
};

export function SessionsList() {
  const sessions = useSessions();
  const revoke = useRevokeSession();
  const revokeOthers = useRevokeOtherSessions();

  if (sessions.isPending) return <Skeleton className="h-24 w-full" />;
  if (sessions.isError)
    return <p className="text-sm text-destructive">{errorMessage(sessions.error)}</p>;
  const items = sessions.data.items;

  return (
    <div className="grid gap-3">
      <ul className="divide-y rounded-lg border">
        {items.map((session) => {
          const Icon = /Mobile|Android|iPhone/.test(session.device.userAgent ?? '')
            ? Smartphone
            : Laptop;
          return (
            <li key={session.id} className="flex items-center gap-3 p-3">
              <Icon className="size-5 text-muted-foreground" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 text-sm font-medium">
                  {describeDevice(session)}
                  {session.current ? <Badge variant="secondary">This device</Badge> : null}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {session.ipAddress ?? 'Unknown IP'} · active {timeAgo(session.lastUsedAt)} ·
                  signed in {new Date(session.createdAt).toLocaleDateString()}
                </p>
              </div>
              {!session.current ? (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={revoke.isPending}
                  onClick={() =>
                    revoke.mutate(session.id, {
                      onSuccess: () => toast.success('Signed out that device'),
                      onError: (e) => toast.error(errorMessage(e)),
                    })
                  }
                >
                  Sign out
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {items.length > 1 ? (
        <div>
          <Button
            variant="outline"
            disabled={revokeOthers.isPending}
            onClick={() =>
              revokeOthers.mutate(undefined, {
                onSuccess: (r) =>
                  toast.success(
                    `Signed out ${r.revoked} other device${r.revoked === 1 ? '' : 's'}`,
                  ),
                onError: (e) => toast.error(errorMessage(e)),
              })
            }
          >
            Sign out all other devices
          </Button>
        </div>
      ) : null}
    </div>
  );
}
