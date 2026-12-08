'use client';

import { RequireAuth } from '@/features/auth/guards';
import { Separator } from '@/components/ui/separator';
import { useMe } from '@/features/auth/api';
import { ChangePasswordForm, SessionsList } from '@/features/settings/security';

function SecuritySettingsPage() {
  const me = useMe().data!;
  return (
    <div className="grid max-w-2xl gap-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Security</h1>
        <p className="text-muted-foreground">
          Manage your password and the devices signed in to your account.
        </p>
      </div>
      <section className="grid gap-3">
        <h2 className="font-medium">Password</h2>
        <ChangePasswordForm me={me} />
      </section>
      <Separator />
      <section className="grid gap-3">
        <h2 className="font-medium">Where you&apos;re signed in</h2>
        <SessionsList />
      </section>
    </div>
  );
}

export default function Page() {
  return (
    <RequireAuth>
      <SecuritySettingsPage />
    </RequireAuth>
  );
}
