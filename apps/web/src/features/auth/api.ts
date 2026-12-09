'use client';

import {
  authTokenResponseSchema,
  meDtoSchema,
  sessionDtoSchema,
  usernameAvailabilitySchema,
  type ChangePasswordInput,
  type LoginInput,
  type MeDto,
  type RegisterInput,
  type UpdatePreferencesInput,
  type UpdateProfileInput,
  type UpdateSettingsInput,
} from '@zevora/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { z } from 'zod';
import { api } from '@/lib/api/client';
import { acceptLogin, endSessionLocally } from '@/lib/auth/session';
import { useAuthStore } from '@/stores/auth-store';

export const meKey = ['me'] as const;

export function useMe() {
  const status = useAuthStore((s) => s.status);
  return useQuery({
    queryKey: meKey,
    queryFn: () => api('/me', { schema: meDtoSchema }),
    enabled: status === 'authenticated',
    staleTime: 60_000,
  });
}

const statusSchema = z.object({ status: z.string() });

export const authApi = {
  register: (input: RegisterInput) =>
    api('/auth/register', { method: 'POST', body: input, auth: false, schema: statusSchema }),
  resendVerification: (email: string) =>
    api('/auth/resend-verification', {
      method: 'POST',
      body: { email },
      auth: false,
      schema: statusSchema,
    }),
  verifyEmail: (token: string) =>
    api('/auth/verify-email', {
      method: 'POST',
      body: { token },
      auth: false,
      schema: statusSchema,
    }),
  verifyEmailCode: (email: string, code: string) =>
    api('/auth/verify-email-code', {
      method: 'POST',
      body: { email, code },
      auth: false,
      schema: statusSchema,
    }),
  forgotPassword: (email: string) =>
    api('/auth/password/forgot', {
      method: 'POST',
      body: { email },
      auth: false,
      schema: statusSchema,
    }),
  resetPassword: (token: string, newPassword: string) =>
    api('/auth/password/reset', {
      method: 'POST',
      body: { token, newPassword },
      auth: false,
      schema: statusSchema,
    }),
  providers: () =>
    api('/auth/providers', { auth: false, schema: z.object({ google: z.boolean() }) }),
};

export function useLogin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: LoginInput) =>
      api('/auth/login', {
        method: 'POST',
        body: input,
        auth: false,
        schema: authTokenResponseSchema,
      }),
    onSuccess: (data) => {
      queryClient.removeQueries({ queryKey: meKey });
      acceptLogin(data.accessToken, data.expiresIn);
    },
  });
}

export function useLogout() {
  const queryClient = useQueryClient();
  const router = useRouter();
  return useMutation({
    mutationFn: () => api('/auth/logout', { method: 'POST', auth: false, csrf: true }),
    onSettled: () => {
      endSessionLocally();
      queryClient.clear();
      router.replace('/login');
    },
  });
}

/** Shared onSuccess for mutations that return the updated MeDto. */
function useSetMe() {
  const queryClient = useQueryClient();
  return (me: MeDto) => queryClient.setQueryData(meKey, me);
}

export function useUpdateProfile() {
  const setMe = useSetMe();
  return useMutation({
    mutationFn: (input: UpdateProfileInput) =>
      api('/me/profile', { method: 'PATCH', body: input, schema: meDtoSchema }),
    onSuccess: setMe,
  });
}

export function useUpdatePreferences() {
  const setMe = useSetMe();
  return useMutation({
    mutationFn: (input: UpdatePreferencesInput) =>
      api('/me/preferences', { method: 'PATCH', body: input, schema: meDtoSchema }),
    onSuccess: setMe,
  });
}

export function useUpdateSettings() {
  const setMe = useSetMe();
  return useMutation({
    mutationFn: (input: UpdateSettingsInput) =>
      api('/me/settings', { method: 'PATCH', body: input, schema: meDtoSchema }),
    onSuccess: setMe,
  });
}

export function useSetUsername() {
  const setMe = useSetMe();
  return useMutation({
    mutationFn: (username: string) =>
      api('/me/username', { method: 'PATCH', body: { username }, schema: meDtoSchema }),
    onSuccess: setMe,
  });
}

export function checkUsername(username: string, signal?: AbortSignal) {
  return api(`/users/username-available?u=${encodeURIComponent(username)}`, {
    schema: usernameAvailabilitySchema,
    signal,
  });
}

export function useUploadAvatar() {
  const setMe = useSetMe();
  return useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append('avatar', file);
      return api('/me/avatar', { method: 'PUT', body: form, schema: meDtoSchema });
    },
    onSuccess: setMe,
  });
}

export function useRemoveAvatar() {
  const setMe = useSetMe();
  return useMutation({
    mutationFn: () => api('/me/avatar', { method: 'DELETE', schema: meDtoSchema }),
    onSuccess: setMe,
  });
}

export function useChangePassword() {
  return useMutation({
    mutationFn: (input: ChangePasswordInput) =>
      api('/auth/password/change', { method: 'POST', body: input, schema: statusSchema }),
  });
}

export const sessionsKey = ['sessions'] as const;

export function useSessions() {
  return useQuery({
    queryKey: sessionsKey,
    queryFn: () =>
      api('/auth/sessions', { schema: z.object({ items: z.array(sessionDtoSchema) }) }),
  });
}

export function useRevokeSession() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api(`/auth/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: sessionsKey }),
  });
}

export function useRevokeOtherSessions() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      api('/auth/sessions', { method: 'DELETE', schema: z.object({ revoked: z.number() }) }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: sessionsKey }),
  });
}
