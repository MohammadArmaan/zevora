'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { registerInputSchema } from '@zevora/contracts';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';
import { FormField, PasswordField } from '@/components/form-field';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ApiError, errorMessage } from '@/lib/api/errors';
import { authApi } from './api';
import { GoogleButton } from './google-button';

type Values = z.input<typeof registerInputSchema>;

export function RegisterForm() {
  const router = useRouter();
  const form = useForm<Values>({
    resolver: zodResolver(registerInputSchema),
    defaultValues: { email: '', password: '', displayName: '' },
  });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    try {
      await authApi.register({
        email: values.email,
        password: values.password,
        displayName: values.displayName,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      router.push(`/check-email?email=${encodeURIComponent(values.email.trim().toLowerCase())}`);
    } catch (error) {
      const fields = error instanceof ApiError ? error.fieldErrors() : {};
      for (const [name, message] of Object.entries(fields)) {
        form.setError(name as keyof Values, { message });
      }
      if (Object.keys(fields).length === 0) form.setError('root', { message: errorMessage(error) });
    }
  });

  return (
    <>
      <GoogleButton />
      <form onSubmit={onSubmit} className="grid gap-4" noValidate>
        {errors.root ? (
          <Alert variant="destructive">
            <AlertDescription>{errors.root.message}</AlertDescription>
          </Alert>
        ) : null}
        <FormField
          label="Your name"
          autoComplete="name"
          error={errors.displayName?.message}
          {...form.register('displayName')}
        />
        <FormField
          label="Email"
          type="email"
          autoComplete="email"
          error={errors.email?.message}
          {...form.register('email')}
        />
        <PasswordField
          label="Password"
          autoComplete="new-password"
          hint="At least 10 characters. A short phrase works well."
          error={errors.password?.message}
          {...form.register('password')}
        />
        <Button type="submit" disabled={isSubmitting}>
          {isSubmitting ? 'Creating account…' : 'Create account'}
        </Button>
      </form>
    </>
  );
}
