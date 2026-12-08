'use client';

import { AuthCard } from '@/features/auth/auth-card';
import { useMe } from '@/features/auth/api';
import { RequireAuth } from '@/features/auth/guards';
import { OnboardingForm } from '@/features/onboarding/onboarding-form';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

function Onboarding() {
  const me = useMe().data!;
  const router = useRouter();
  useEffect(() => {
    if (me.onboardingComplete) router.replace('/app');
  }, [me.onboardingComplete, router]);
  return (
    <AuthCard
      title={`Welcome, ${me.profile.displayName.split(' ')[0]}`}
      description="Pick a username and a photo so people can find you."
    >
      <OnboardingForm me={me} />
    </AuthCard>
  );
}

export default function Page() {
  return (
    <RequireAuth allowIncompleteOnboarding>
      <Onboarding />
    </RequireAuth>
  );
}
