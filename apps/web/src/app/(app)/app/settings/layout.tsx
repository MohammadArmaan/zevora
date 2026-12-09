import type { ReactNode } from 'react';

export default function Layout({ children }: { children: ReactNode }) {
  return <div className="px-4 py-6 md:px-10 md:py-10">{children}</div>;
}
