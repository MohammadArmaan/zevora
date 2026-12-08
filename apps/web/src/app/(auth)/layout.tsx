import type { ReactNode } from 'react';
import { GuestOnly } from '@/features/auth/guards';

export default function GuestLayout({ children }: { children: ReactNode }) {
  return <GuestOnly>{children}</GuestOnly>;
}
