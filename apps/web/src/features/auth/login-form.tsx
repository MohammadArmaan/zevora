'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { emailSchema } from '@zevora/contracts';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { FormField, PasswordField } from '@/components/form-field';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ApiError, errorMessage } from '@/lib/api/errors';
import { authApi, useLogin } from './api';
import { GoogleButton } from './google-button';

const schema = z.object({ email: emailSchema, password: z.string().min(1, 'Enter your password') });
type Values = z.infer<typeof schema>;

const GOOGLE_ERRORS: Record<string, string> = {
  cancelled: 'Google sign-in was cancelled.',
  invalid_state: 'That sign-in link expired. Please try again.',
  email_unverified: 'Your Google account email is not verified.',
  failed: 'Google sign-in failed. Please try again.',
};

export function LoginForm() {
  const params = useSearchParams();
  const next = params.get('next');
  const router = useRouter();
  const login = useLogin();
  const [unverifiedEmail, setUnverifiedEmail] = useState<string | null>(null);
  const [resent, setResent] = useState(false);
  const form = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: { email: '', password: '' },
  });
  const oauthError = params.get('error');

  const onSubmit = form.handleSubmit(async (values) => {
    setUnverifiedEmail(null);
    try {
      await login.mutateAsync({ ...values, device: { platform: 'WEB' } });
      router.replace(next?.startsWith('/') && !next.startsWith('//') ? next : '/app');
    } catch (error) {
      if (error instanceof ApiError && error.code === 'EMAIL_NOT_VERIFIED')
        setUnverifiedEmail(values.email);
    }
  });

  return (
    <>
      <GoogleButton next={next} />
      <form onSubmit={onSubmit} className="grid gap-4" noValidate>
        {oauthError && GOOGLE_ERRORS[oauthError] ? (
          <Alert variant="destructive">
            <AlertDescription>{GOOGLE_ERRORS[oauthError]}</AlertDescription>
          </Alert>
        ) : null}
        {login.isError && !unverifiedEmail ? (
          <Alert variant="destructive">
            <AlertDescription>{errorMessage(login.error)}</AlertDescription>
          </Alert>
        ) : null}
        {unverifiedEmail ? (
          <Alert>
            <AlertDescription>
              Verify your email first. Check your inbox for the link.{' '}
              {resent ? (
                'A new link is on its way.'
              ) : (
                <button
                  type="button"
                  className="font-medium underline underline-offset-4"
                  onClick={() =>
                    void authApi.resendVerification(unverifiedEmail).then(() => setResent(true))
                  }
                >
                  Resend link
                </button>
              )}
            </AlertDescription>
          </Alert>
        ) : null}
        <FormField
          label="Email"
          type="email"
          autoComplete="email"
          error={form.formState.errors.email?.message}
          {...form.register('email')}
        />
        <PasswordField
          label="Password"
          autoComplete="current-password"
          error={form.formState.errors.password?.message}
          {...form.register('password')}
        />
        <div className="-mt-2 text-right text-sm">
          <Link
            href="/forgot-password"
            className="text-muted-foreground underline-offset-4 hover:underline"
          >
            Forgot password?
          </Link>
        </div>
        <Button type="submit" disabled={login.isPending}>
          {login.isPending ? 'Signing in…' : 'Sign in'}
        </Button>
      </form>
    </>
  );
}
