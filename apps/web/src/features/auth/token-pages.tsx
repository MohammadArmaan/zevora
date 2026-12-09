'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { emailSchema, passwordSchema } from '@zevora/contracts';
import { useMutation } from '@tanstack/react-query';
import { CheckCircle2, MailCheck, XCircle } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { FormField, PasswordField } from '@/components/form-field';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/api/errors';
import { refreshSession } from '@/lib/auth/session';
import { authApi } from './api';

/** Shown after sign-up: enter the emailed 6-digit code (or open the link in the same email). */
export function CheckEmail() {
  const email = useSearchParams().get('email');
  const router = useRouter();
  const [code, setCode] = useState('');
  const resend = useMutation({ mutationFn: (value: string) => authApi.resendVerification(value) });
  const verify = useMutation({
    mutationFn: (value: string) => authApi.verifyEmailCode(email ?? '', value),
    onSuccess: () => {
      toast.success('Email verified. You can sign in now.');
      router.replace('/login');
    },
  });
  return (
    <div className="grid gap-4 text-sm">
      <MailCheck className="size-10 text-muted-foreground" aria-hidden />
      <p>
        We sent a 6-digit code to <strong>{email ?? 'your email'}</strong>. Enter it below, or open
        the link in the same email. The code expires in 10 minutes.
      </p>
      {email ? (
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (code.length === 6) verify.mutate(code);
          }}
        >
          <label htmlFor="otp" className="font-medium">
            Verification code
          </label>
          <input
            id="otp"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
            className="h-12 rounded-lg border bg-background px-3 text-center font-mono text-2xl tracking-[0.5em] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            placeholder="······"
          />
          {verify.isError ? (
            <p role="alert" className="text-destructive">
              {errorMessage(verify.error)}
            </p>
          ) : null}
          <Button type="submit" disabled={code.length !== 6 || verify.isPending}>
            {verify.isPending ? 'Checking…' : 'Verify'}
          </Button>
        </form>
      ) : null}
      {email ? (
        <Button
          variant="outline"
          disabled={resend.isPending || resend.isSuccess}
          onClick={() => resend.mutate(email)}
        >
          {resend.isSuccess ? 'Sent — check your inbox' : 'Send a new code'}
        </Button>
      ) : null}
    </div>
  );
}

/** Landing page of the verification email link. */
export function VerifyEmail() {
  const token = useSearchParams().get('token');
  const verify = useMutation({ mutationFn: authApi.verifyEmail });
  const started = useRef(false);
  useEffect(() => {
    // Tokens are single-use: make sure StrictMode's double effect doesn't spend it twice.
    if (token && !started.current) {
      started.current = true;
      verify.mutate(token);
    }
  }, [token, verify]);

  if (!token || verify.isError) {
    return (
      <div className="grid gap-4 text-sm">
        <XCircle className="size-10 text-destructive" aria-hidden />
        <p>{verify.isError ? errorMessage(verify.error) : 'This link is missing its token.'}</p>
        <Button asChild variant="outline">
          <Link href="/login">Back to sign in</Link>
        </Button>
      </div>
    );
  }
  if (verify.isSuccess) {
    return (
      <div className="grid gap-4 text-sm">
        <CheckCircle2 className="size-10 text-emerald-600" aria-hidden />
        <p>Your email is verified. You can sign in now.</p>
        <Button asChild>
          <Link href="/login">Sign in</Link>
        </Button>
      </div>
    );
  }
  return <p className="text-sm text-muted-foreground">Verifying…</p>;
}

export function ForgotPasswordForm() {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const form = useForm<{ email: string }>({
    resolver: zodResolver(z.object({ email: emailSchema })),
    defaultValues: { email: '' },
  });
  const onSubmit = form.handleSubmit(async ({ email }) => {
    try {
      await authApi.forgotPassword(email);
      setSentTo(email);
    } catch (error) {
      form.setError('root', { message: errorMessage(error) });
    }
  });
  if (sentTo) {
    return (
      <p className="text-sm">
        If an account exists for <strong>{sentTo}</strong>, a reset link is on its way. It expires
        in 1 hour.
      </p>
    );
  }
  return (
    <form onSubmit={onSubmit} className="grid gap-4" noValidate>
      {form.formState.errors.root ? (
        <Alert variant="destructive">
          <AlertDescription>{form.formState.errors.root.message}</AlertDescription>
        </Alert>
      ) : null}
      <FormField
        label="Email"
        type="email"
        autoComplete="email"
        error={form.formState.errors.email?.message}
        {...form.register('email')}
      />
      <Button type="submit" disabled={form.formState.isSubmitting}>
        Send reset link
      </Button>
    </form>
  );
}

const resetSchema = z
  .object({ newPassword: passwordSchema, confirm: z.string() })
  .refine((v) => v.newPassword === v.confirm, {
    path: ['confirm'],
    message: 'Passwords do not match',
  });

export function ResetPasswordForm() {
  const token = useSearchParams().get('token');
  const router = useRouter();
  const form = useForm<z.infer<typeof resetSchema>>({
    resolver: zodResolver(resetSchema),
    defaultValues: { newPassword: '', confirm: '' },
  });
  const onSubmit = form.handleSubmit(async ({ newPassword }) => {
    if (!token) return;
    try {
      await authApi.resetPassword(token, newPassword);
      await refreshSession(); // clears any stale local session; all sessions were revoked
      toast.success('Password updated. Sign in with your new password.');
      router.replace('/login');
    } catch (error) {
      form.setError('root', { message: errorMessage(error) });
    }
  });
  if (!token)
    return <p className="text-sm">This reset link is missing its token. Request a new one.</p>;
  return (
    <form onSubmit={onSubmit} className="grid gap-4" noValidate>
      {form.formState.errors.root ? (
        <Alert variant="destructive">
          <AlertDescription>{form.formState.errors.root.message}</AlertDescription>
        </Alert>
      ) : null}
      <PasswordField
        label="New password"
        autoComplete="new-password"
        error={form.formState.errors.newPassword?.message}
        {...form.register('newPassword')}
      />
      <PasswordField
        label="Confirm password"
        autoComplete="new-password"
        error={form.formState.errors.confirm?.message}
        {...form.register('confirm')}
      />
      <p className="text-xs text-muted-foreground">Resetting signs you out on every device.</p>
      <Button type="submit" disabled={form.formState.isSubmitting}>
        Update password
      </Button>
    </form>
  );
}

/** Google OAuth returns here; the refresh cookie is already set, so exchange it for a token. */
export function AuthComplete() {
  const params = useSearchParams();
  const router = useRouter();
  const ran = useRef(false);
  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    const error = params.get('error');
    if (error) {
      router.replace(`/login?error=${encodeURIComponent(error)}`);
      return;
    }
    const next = params.get('next');
    void refreshSession().then((token) => {
      router.replace(
        token
          ? next?.startsWith('/') && !next.startsWith('//')
            ? next
            : '/app'
          : '/login?error=failed',
      );
    });
  }, [params, router]);
  return <p className="text-sm text-muted-foreground">Signing you in…</p>;
}
