import { BackendStatus } from '@/features/system/backend-status';
import { Bot, CalendarClock, MessageCircle, Video } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';

const pillars = [
  {
    icon: MessageCircle,
    title: 'Messaging',
    body: 'Direct and group chats with media, voice notes, live location and receipts.',
  },
  {
    icon: Video,
    title: 'Calls & meetings',
    body: 'Voice and video calls, group meetings and screen sharing.',
  },
  {
    icon: Bot,
    title: 'AI assistant',
    body: 'Summaries, natural-language search and writing help — always under your control.',
  },
  {
    icon: CalendarClock,
    title: 'Calendar',
    body: 'Events detected from conversations become proposals you confirm, with reminders.',
  },
];

export default function HomePage() {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col items-center justify-center gap-12 px-6 py-24">
      <section className="flex flex-col items-center gap-5 text-center">
        <BackendStatus />
        <h1 className="text-5xl font-semibold tracking-tight sm:text-6xl">Zevora</h1>
        <p className="max-w-xl text-balance text-lg text-muted-foreground">
          Personal and professional communication in one place, with an AI assistant that works for
          you.
        </p>
        <div className="flex gap-3">
          <Button asChild size="lg">
            <Link href="/register">Get started</Link>
          </Button>
          <Button asChild size="lg" variant="outline">
            <Link href="/login">Sign in</Link>
          </Button>
        </div>
      </section>

      <section aria-label="What Zevora does" className="grid w-full gap-4 sm:grid-cols-2">
        {pillars.map(({ icon: Icon, title, body }) => (
          <article key={title} className="rounded-xl border bg-card p-5">
            <Icon aria-hidden className="mb-3 size-5 text-muted-foreground" />
            <h2 className="font-medium">{title}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{body}</p>
          </article>
        ))}
      </section>
    </main>
  );
}
