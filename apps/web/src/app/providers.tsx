'use client';

import { LookApplier } from '@/components/look-applier';
import { QueryClient } from '@tanstack/react-query';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { ThemeProvider } from 'next-themes';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ApiError } from '@/lib/api/errors';
import { CACHE_MAX_AGE, PERSISTED_KEYS, queryPersister } from '@/lib/query-persist';
import { listenForCrossTabLogout, refreshSession } from '@/lib/auth/session';

/** Restores the session from the refresh cookie once per page load. */
function SessionBootstrap() {
  const router = useRouter();
  useEffect(() => {
    void refreshSession();
    return listenForCrossTabLogout(() => router.replace('/login'));
  }, [router]);
  return null;
}

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: (count, error) =>
              count < 2 &&
              !(error instanceof ApiError && error.status >= 400 && error.status < 500),
            refetchOnWindowFocus: false,
            // Must outlive the saved copy or restored chats would be thrown away at once.
            gcTime: CACHE_MAX_AGE,
          },
        },
      }),
  );
  return (
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem disableTransitionOnChange>
      <PersistQueryClientProvider
        client={queryClient}
        persistOptions={{
          persister: queryPersister,
          maxAge: CACHE_MAX_AGE,
          dehydrateOptions: {
            shouldDehydrateQuery: (query) =>
              query.state.status === 'success' && PERSISTED_KEYS.has(String(query.queryKey[0])),
          },
        }}
      >
        <TooltipProvider>
          <SessionBootstrap />
          <LookApplier />
          {children}
          <Toaster richColors position="top-center" />
        </TooltipProvider>
      </PersistQueryClientProvider>
    </ThemeProvider>
  );
}
