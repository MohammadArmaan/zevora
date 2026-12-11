import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AuthCard } from '@/features/auth/auth-card';
import { VerifyEmail } from '@/features/auth/token-pages';

export const metadata: Metadata = { title: 'Verify your email', robots: { index: false } };

export default function Page() {
  return (
    <AuthCard title="Verify your email">
      <Suspense>
        <VerifyEmail />
      </Suspense>
    </AuthCard>
  );
}
