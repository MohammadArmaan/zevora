import type { Metadata } from 'next';
import Link from 'next/link';
import { Logo, LogoMark } from '@/components/brand/logo';
import { Button } from '@/components/ui/button';

export const metadata: Metadata = { title: 'Page not found' };

export default function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col p-6">
      <Logo />
      <div className="flex flex-1 flex-col items-center justify-center text-center">
        <LogoMark className="size-16 -rotate-12 opacity-80" />
        <p className="text-gradient mt-6 font-display text-7xl font-extrabold">404</p>
        <h1 className="mt-2 font-display text-2xl font-bold">This page left the chat</h1>
        <p className="mt-2 max-w-sm text-muted-foreground">
          The link may be old or mistyped. Your conversations are where you left them.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <Button asChild variant="brand">
            <Link href="/app">Open chats</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/">Go home</Link>
          </Button>
        </div>
      </div>
    </main>
  );
}
