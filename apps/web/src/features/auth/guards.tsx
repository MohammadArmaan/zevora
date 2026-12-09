'use client';

import { usePathname, useRouter } from 'next/navigation';
import { Suspense, useEffect, type ReactNode } from 'react';
import { useAuthStore } from '@/stores/auth-store';
import { useMe } from './api';

function FullPageSpinner() {
  return (
    <div
      className="flex min-h-screen items-center justify-center"
      aria-busy="true"
      aria-live="polite"
    >
      <div className="size-6 animate-spin rounded-full border-2 border-muted-foreground/30 border-t-foreground" />
      <span className="sr-only">Loading…</span>
    </div>
  );
}

/**
 * UX guard only — the API is the security boundary (every endpoint checks the token).
 * Sends signed-out users to /login and un-onboarded users to /onboarding.
 *
 * Use it inside a page, never around `{children}` in a layout: a layout that withholds
 * `{children}` drops the page segment, which breaks Next's instant-navigation checks.
 */
function Guard({
  children,
  allowIncompleteOnboarding = false,
}: {
  children: ReactNode;
  allowIncompleteOnboarding?: boolean;
}) {
  const status = useAuthStore((s) => s.status);
  const me = useMe();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (status === 'anonymous') router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    if (me.data && !me.data.onboardingComplete && !allowIncompleteOnboarding)
      router.replace('/onboarding');
  }, [status, me.data, allowIncompleteOnboarding, pathname, router]);

  if (status !== 'authenticated' || !me.data) return <FullPageSpinner />;
  if (!me.data.onboardingComplete && !allowIncompleteOnboarding) return <FullPageSpinner />;
  return children;
}

/** For login/register pages: already signed-in users go straight to the app. */
export function GuestOnly({ children }: { children: ReactNode }) {
  const status = useAuthStore((s) => s.status);
  const router = useRouter();
  useEffect(() => {
    if (status === 'authenticated') router.replace('/app');
  }, [status, router]);
  // Always render the page so the route segment stays in the tree; keep it invisible
  // (and inert) until we know there is no session, so signed-in users never see it flash.
  if (status === 'anonymous') return children;
  return (
    <>
      <div className="invisible" inert aria-hidden>
        {children}
      </div>
      <div className="fixed inset-0">
        <FullPageSpinner />
      </div>
    </>
  );
}

export function RequireAuth(props: { children: ReactNode; allowIncompleteOnboarding?: boolean }) {
  // usePathname is request-time data; the boundary lets the surrounding shell prerender.
  return (
    <Suspense fallback={<FullPageSpinner />}>
      <Guard {...props} />
    </Suspense>
  );
}
