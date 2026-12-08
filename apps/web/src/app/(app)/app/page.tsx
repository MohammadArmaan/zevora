'use client';

import { RequireAuth } from '@/features/auth/guards';
import { useMe } from '@/features/auth/api';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import Link from 'next/link';

function HomePage() {
  const me = useMe().data!;
  return (
    <div className="grid max-w-3xl gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          Hi, {me.profile.displayName.split(' ')[0]}
        </h1>
        <p className="text-muted-foreground">
          Your account is set up. Messaging arrives in the next release.
        </p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Your account</CardTitle>
          <CardDescription>How others will find you on Zevora.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-2 text-sm">
          <p>
            <span className="text-muted-foreground">Username:</span> @{me.username}
          </p>
          <p className="flex items-center gap-2">
            <span className="text-muted-foreground">Sign-in methods:</span>
            {me.hasPassword ? <Badge variant="secondary">Password</Badge> : null}
            {me.linkedProviders.includes('google') ? (
              <Badge variant="secondary">Google</Badge>
            ) : null}
          </p>
          <p>
            <span className="text-muted-foreground">Timezone:</span> {me.timezone}
          </p>
          <p className="pt-2">
            <Link href="/app/settings" className="underline underline-offset-4">
              Edit profile
            </Link>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

export default function Page() {
  return (
    <RequireAuth>
      <HomePage />
    </RequireAuth>
  );
}
