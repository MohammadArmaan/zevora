import Link from 'next/link';
import type { ReactNode } from 'react';
import { Logo } from '@/components/brand/logo';
import { LegalLinks } from './legal-links';

/** Where people can reach whoever runs this site. Set on the web host, never committed. */
export const CONTACT_EMAIL = process.env.NEXT_PUBLIC_CONTACT_EMAIL;

export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mx-auto grid max-w-2xl gap-8 px-5 py-10">
      <Link href="/" aria-label="Zevora home" className="justify-self-start">
        <Logo />
      </Link>
      <main className="grid gap-4 leading-relaxed [&_h2]:mt-4 [&_h2]:text-lg [&_h2]:font-semibold [&_ul]:list-disc [&_ul]:pl-5">
        <h1 className="font-display text-3xl font-bold">{title}</h1>
        <p className="text-sm text-muted-foreground">Last updated 11 December 2026</p>
        {children}
      </main>
      <footer className="border-t pt-6">
        <LegalLinks />
      </footer>
    </div>
  );
}
