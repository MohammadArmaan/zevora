import type { ReactNode } from 'react';
import { AppShell } from '@/components/layout/app-shell';

// Always renders `{children}`; each page guards itself with <RequireAuth>.
export default function AppLayout({ children }: { children: ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
