import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AuthCard } from '@/features/auth/auth-card';
import { AuthComplete } from '@/features/auth/token-pages';

export const metadata: Metadata = { title: 'Signing in', robots: { index: false } };

export default function Page() {
  return (
    <AuthCard title="Signing in">
      <Suspense>
        <AuthComplete />
      </Suspense>
    </AuthCard>
  );
}
