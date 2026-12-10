'use client';

import { RequireAuth } from '@/features/auth/guards';
import { LogOut } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { useLogout, useMe } from '@/features/auth/api';
import { AvatarUploader } from '@/features/settings/avatar-uploader';
import { ProfileForm } from '@/features/settings/profile-form';

function ProfileSettingsPage() {
  const me = useMe().data!;
  const logout = useLogout();
  return (
    <div className="grid max-w-xl gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Profile</h1>
        <p className="text-muted-foreground">
          @{me.username} · {me.email}
        </p>
      </div>
      <AvatarUploader name={me.profile.displayName} url={me.profile.avatarUrl} />
      <Separator />
      <ProfileForm me={me} />
      {/* Wider screens have this in the account menu on the side bar. */}
      <div className="grid gap-4 md:hidden">
        <Separator />
        <Button
          variant="ghost"
          className="justify-self-start px-2 text-destructive"
          disabled={logout.isPending}
          onClick={() => logout.mutate()}
        >
          <LogOut /> Sign out
        </Button>
      </div>
    </div>
  );
}

export default function Page() {
  return (
    <RequireAuth>
      <ProfileSettingsPage />
    </RequireAuth>
  );
}
