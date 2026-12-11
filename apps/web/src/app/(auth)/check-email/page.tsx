import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AuthCard } from '@/features/auth/auth-card';
import { CheckEmail } from '@/features/auth/token-pages';

export const metadata: Metadata = {
  title: 'Check your email',
  description: 'Enter the code we emailed you to finish creating your Zevora account.',
  robots: { index: false },
};

export default function Page() {
  return (
    <AuthCard title="Check your email">
      <Suspense>
        <CheckEmail />
      </Suspense>
    </AuthCard>
  );
}
