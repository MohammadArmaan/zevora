import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AuthCard } from '@/features/auth/auth-card';
import { RegisterForm } from '@/features/auth/register-form';
import Link from 'next/link';
export const metadata: Metadata = {
  title: 'Create your account',
  description: 'Create a free Zevora account to chat, call and share your screen.',
  alternates: { canonical: '/register' },
};

export default function Page() {
  return (
    <AuthCard
      title="Create your account"
      description="Chats, calls and an AI assistant in one place."
      footer={
        <span>
          Already have an account?{' '}
          <Link
            href="/login"
            className="font-medium text-foreground underline-offset-4 hover:underline"
          >
            Sign in
          </Link>
        </span>
      }
    >
      <Suspense>
        <RegisterForm />
      </Suspense>
    </AuthCard>
  );
}
