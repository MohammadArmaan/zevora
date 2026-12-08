import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AuthCard } from '@/features/auth/auth-card';
import { LoginForm } from '@/features/auth/login-form';
import Link from 'next/link';
export const metadata: Metadata = { title: 'Sign in' };

export default function Page() {
  return (
    <AuthCard
      title="Sign in"
      description="Welcome back to Zevora."
      footer={
        <span>
          New to Zevora?{' '}
          <Link
            href="/register"
            className="font-medium text-foreground underline-offset-4 hover:underline"
          >
            Create an account
          </Link>
        </span>
      }
    >
      <Suspense>
        <LoginForm />
      </Suspense>
    </AuthCard>
  );
}
