import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Suspense } from 'react';
import { SettingsNav } from '@/features/settings/settings-nav';

// Always renders `{children}`; each page guards itself with <RequireAuth>.
export const metadata: Metadata = { title: 'Settings' };

export default function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto grid w-full max-w-3xl grid-cols-[minmax(0,1fr)] gap-6 p-4 md:p-8">
      <Suspense fallback={<div className="h-10" />}>
        <SettingsNav />
      </Suspense>
      {children}
    </div>
  );
}
