'use client';

import { RequireAuth } from '@/features/auth/guards';
import { Separator } from '@/components/ui/separator';
import { useMe } from '@/features/auth/api';
import { AvatarUploader } from '@/features/settings/avatar-uploader';
import { ProfileForm } from '@/features/settings/profile-form';

function ProfileSettingsPage() {
  const me = useMe().data!;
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
