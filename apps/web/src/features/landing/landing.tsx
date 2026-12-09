'use client';

import { useGSAP } from '@gsap/react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import {
  ArrowRight,
  Bot,
  CalendarClock,
  CheckCheck,
  Lock,
  MessageCircle,
  Radio,
  Users,
  Video,
} from 'lucide-react';
import Link from 'next/link';
import { useRef, type ReactNode } from 'react';
import { Logo } from '@/components/brand/logo';
import { ThemeToggle } from '@/components/theme-toggle';
import { Button } from '@/components/ui/button';
import { BackendStatus } from '@/features/system/backend-status';

gsap.registerPlugin(useGSAP, ScrollTrigger);

/** Each word sits in a clipping mask so it can slide up out of "nothing". */
function Words({ text, className }: { text: string; className?: string }) {
  return (
    <>
      {text.split(' ').map((word, i) => (
        <span key={i} className="inline-block overflow-hidden pb-[0.12em] align-bottom">
          <span className={`word inline-block ${className ?? ''}`}>{word}&nbsp;</span>
        </span>
      ))}
    </>
  );
}

const PILLARS: Array<{
  icon: typeof MessageCircle;
  title: string;
  body: string;
  status: 'live' | 'soon';
}> = [
  {
    icon: MessageCircle,
    title: 'Realtime messaging',
    body: 'Direct and group chats that arrive the instant they are sent, in order, exactly once.',
    status: 'live',
  },
  {
    icon: Radio,
    title: 'Presence & typing',
    body: 'See who is online and who is typing. Last seen respects each person’s privacy setting.',
    status: 'live',
  },
  {
    icon: Lock,
    title: 'Private by design',
    body: 'Find people only by exact username. No phone book scraping, no public directory.',
    status: 'live',
  },
  {
    icon: Video,
    title: 'Calls & meetings',
    body: 'Voice and video calls, group meetings and screen sharing.',
    status: 'soon',
  },
  {
    icon: Bot,
    title: 'AI assistant',
    body: 'Summaries, search by meaning and writing help, always under your control.',
    status: 'soon',
  },
  {
    icon: CalendarClock,
    title: 'Calendar',
    body: 'Events detected in conversations become proposals you confirm.',
    status: 'soon',
  },
];

const MARQUEE = ['Realtime', 'Private', 'Groups', 'Presence', 'Ordered', 'Fast', 'Yours'];

const DEMO: Array<{ mine: boolean; text: string }> = [
  { mine: false, text: 'Are we still on for the launch call?' },
  { mine: true, text: 'Yes. Sending the notes now.' },
  { mine: false, text: 'Perfect. Looping in the whole team 🚀' },
  { mine: true, text: 'Group created. Everyone is in.' },
];

function Section({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={`relative px-6 md:px-12 ${className ?? ''}`}>{children}</section>;
}

export function Landing() {
  const root = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      const mm = gsap.matchMedia();

      // Reduced motion: leave everything in its final, readable state.
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        // Nav gains a stronger glass once the page moves.
        ScrollTrigger.create({
          start: 'top -40',
          end: 99999,
          toggleClass: { targets: '.nav', className: 'nav-scrolled' },
        });

        // Hero: headline words slide up out of their masks, then everything else follows.
        gsap
          .timeline({ defaults: { ease: 'power4.out' } })
          .from('.hero .word', { yPercent: 115, duration: 1.1, stagger: 0.07 })
          .from('.hero-fade', { y: 24, opacity: 0, duration: 0.8, stagger: 0.12 }, '-=0.6')
          .from('.hero-art', { scale: 0.7, opacity: 0, rotate: -8, duration: 1.2 }, 0.2)
          .from(
            '.hero-bubble',
            { y: 60, opacity: 0, scale: 0.8, duration: 0.9, stagger: 0.15 },
            0.6,
          );

        // Parallax: hero art and bubbles drift at different speeds while scrolling away.
        gsap.utils.toArray<HTMLElement>('.parallax').forEach((el) => {
          gsap.to(el, {
            yPercent: Number(el.dataset.speed ?? -20),
            ease: 'none',
            scrollTrigger: { trigger: '.hero', start: 'top top', end: 'bottom top', scrub: true },
          });
        });

        // Marquee rows move opposite ways and speed up with scroll direction.
        gsap.utils.toArray<HTMLElement>('.marquee-row').forEach((row, i) => {
          gsap.to(row, {
            xPercent: i % 2 ? 12 : -12,
            ease: 'none',
            scrollTrigger: {
              trigger: '.marquee',
              start: 'top bottom',
              end: 'bottom top',
              scrub: 0.6,
            },
          });
        });

        // Cut-out reveal: a small arched window opens up to the full bleed while the text scales in.
        const reveal = gsap.timeline({
          scrollTrigger: {
            trigger: '.reveal',
            start: 'top top',
            end: '+=120%',
            scrub: 0.8,
            pin: true,
            anticipatePin: 1,
          },
        });
        reveal
          .fromTo(
            '.reveal-card',
            { clipPath: 'inset(22% 26% 22% 26% round 220px 220px 48px 48px)' },
            {
              clipPath: 'inset(0% 0% 0% 0% round 0px 0px 0px 0px)',
              ease: 'power2.inOut',
              duration: 1,
            },
          )
          .fromTo(
            '.reveal-text',
            { scale: 0.7, opacity: 0.2 },
            { scale: 1, opacity: 1, duration: 1 },
            0,
          )
          .fromTo('.reveal-sub', { y: 40, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5 }, 0.6);

        // Section headings: words rise as they enter.
        gsap.utils.toArray<HTMLElement>('.rise').forEach((block) => {
          gsap.from(block.querySelectorAll('.word'), {
            yPercent: 115,
            duration: 0.9,
            stagger: 0.06,
            ease: 'power4.out',
            scrollTrigger: { trigger: block, start: 'top 85%' },
          });
        });

        // Chat preview: bubbles pop in one after another as the phone scrolls into view.
        gsap.from('.demo-bubble', {
          y: 30,
          opacity: 0,
          scale: 0.9,
          stagger: 0.5,
          ease: 'back.out(1.6)',
          scrollTrigger: { trigger: '.demo', start: 'top 70%' },
        });
        gsap.from('.demo-shell', {
          rotate: 6,
          y: 80,
          opacity: 0,
          ease: 'power3.out',
          scrollTrigger: { trigger: '.demo', start: 'top 85%', end: 'top 40%', scrub: true },
        });

        // CTA: shape snaps in from the side.
        gsap.from('.cta-card', {
          y: 80,
          opacity: 0,
          scale: 0.94,
          ease: 'power3.out',
          scrollTrigger: { trigger: '.cta', start: 'top 80%', end: 'top 45%', scrub: true },
        });
      });

      // Horizontal pillars: pinned and scrubbed on larger screens, plain stacked cards on phones.
      mm.add('(min-width: 768px) and (prefers-reduced-motion: no-preference)', () => {
        const track = root.current?.querySelector<HTMLElement>('.track');
        if (!track) return;
        gsap.to(track, {
          x: () => -(track.scrollWidth - window.innerWidth + 96),
          ease: 'none',
          scrollTrigger: {
            trigger: '.pillars',
            start: 'top top',
            end: () => `+=${track.scrollWidth}`,
            scrub: 0.8,
            pin: true,
            anticipatePin: 1,
            invalidateOnRefresh: true,
          },
        });
        gsap.from('.pillar-card', {
          opacity: 0,
          y: 60,
          rotate: 3,
          stagger: 0.12,
          ease: 'power3.out',
          scrollTrigger: { trigger: '.pillars', start: 'top 70%' },
        });
      });

      return () => mm.revert();
    },
    { scope: root },
  );

  return (
    <div ref={root} className="overflow-x-clip">
      {/* NAV */}
      <header className="nav glass fixed inset-x-3 top-3 z-50 mx-auto flex max-w-6xl items-center justify-between rounded-full py-2 pr-2 pl-5 transition-shadow [&.nav-scrolled]:shadow-xl">
        <Logo />
        <nav
          aria-label="Primary"
          className="hidden items-center gap-7 text-sm font-medium text-muted-foreground md:flex"
        >
          <a href="#why" className="hover:text-foreground">
            Why Zevora
          </a>
          <a href="#features" className="hover:text-foreground">
            Features
          </a>
          <a href="#preview" className="hover:text-foreground">
            Preview
          </a>
        </nav>
        <div className="flex items-center gap-2">
          <ThemeToggle />
          <Button asChild variant="ghost" className="hidden sm:inline-flex">
            <Link href="/login">Sign in</Link>
          </Button>
          <Button asChild variant="brand">
            <Link href="/register">Get started</Link>
          </Button>
        </div>
      </header>

      <main>
        {/* HERO */}
        <Section className="hero relative flex min-h-dvh items-center overflow-hidden pt-28 pb-16">
          <div
            className="parallax animate-float absolute -top-24 -left-24 size-[28rem] rounded-full bg-brand opacity-25 blur-3xl"
            data-speed="-30"
          />
          <div
            className="parallax absolute -right-32 bottom-0 size-[32rem] rounded-full bg-brand opacity-20 blur-3xl"
            data-speed="-45"
          />

          <div className="relative mx-auto grid w-full max-w-6xl items-center gap-12 lg:grid-cols-[1.15fr_1fr]">
            <div>
              <p className="hero-fade glass mb-6 inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-sm font-semibold">
                <span className="size-2 rounded-full bg-brand animate-ring" /> Realtime messaging is
                live
              </p>
              <h1 className="font-display text-[clamp(2.75rem,7vw,6.25rem)] leading-[0.95] font-extrabold tracking-tight">
                <Words text="Talk like" />
                <br />
                <Words text="you mean it." className="text-gradient" />
              </h1>
              <p className="hero-fade mt-7 max-w-xl text-lg text-balance text-muted-foreground md:text-xl">
                Personal and professional conversations in one bold, private place, with an
                assistant that works for you.
              </p>
              <div className="hero-fade mt-9 flex flex-wrap items-center gap-3">
                <Button asChild size="lg" variant="brand" className="h-13 px-8 text-base">
                  <Link href="/register">
                    Start chatting <ArrowRight />
                  </Link>
                </Button>
                <Button asChild size="lg" variant="glass" className="h-13 px-8 text-base">
                  <Link href="/login">I have an account</Link>
                </Button>
              </div>
            </div>

            {/* Decorative arch with floating conversation fragments */}
            <div className="relative mx-auto aspect-[4/5] w-full max-w-md" aria-hidden>
              <div
                className="hero-art parallax cut-arch bg-brand animate-pan absolute inset-0 bg-[length:200%_200%]"
                data-speed="-8"
              />
              <div
                className="hero-bubble parallax glass-strong absolute top-[14%] -left-6 max-w-[70%] rounded-3xl rounded-bl-md px-4 py-3 text-sm font-medium shadow-xl"
                data-speed="-18"
              >
                Did you see the new design? 👀
              </div>
              <div
                className="hero-bubble parallax absolute top-[44%] -right-4 max-w-[70%] rounded-3xl rounded-br-md bg-foreground px-4 py-3 text-sm font-medium text-background shadow-xl"
                data-speed="-28"
              >
                Obsessed. Shipping it today.
              </div>
              <div
                className="hero-bubble parallax glass-strong absolute bottom-[10%] left-4 flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-semibold shadow-xl"
                data-speed="-14"
              >
                <span className="grid size-6 place-items-center rounded-full bg-brand text-white">
                  <Users className="size-3.5" />
                </span>
                Launch crew · 12 online
              </div>
            </div>
          </div>
        </Section>

        {/* MARQUEE */}
        <div className="marquee border-y bg-foreground py-5 text-background" aria-hidden>
          {[0, 1].map((row) => (
            <div
              key={row}
              className={`marquee-row flex w-max gap-10 whitespace-nowrap ${row ? 'mt-2' : ''}`}
            >
              {Array.from({ length: 3 }, () => MARQUEE)
                .flat()
                .map((word, i) => (
                  <span
                    key={i}
                    className="font-display text-4xl font-extrabold tracking-tight uppercase md:text-6xl"
                  >
                    {word} <span className="text-gradient">✦</span>
                  </span>
                ))}
            </div>
          ))}
        </div>

        {/* CUT-OUT REVEAL */}
        <section id="why" className="reveal relative grid h-dvh place-items-center overflow-hidden">
          <div className="reveal-card bg-brand animate-pan absolute inset-0 bg-[length:200%_200%]" />
          <div className="relative px-6 text-center text-white">
            <h2 className="reveal-text font-display text-[clamp(3rem,11vw,10rem)] leading-[0.9] font-extrabold tracking-tighter">
              Say it.
              <br />
              Now.
            </h2>
            <p className="reveal-sub mx-auto mt-6 max-w-xl text-lg font-medium text-white/90 md:text-xl">
              Messages are ordered, never duplicated, and land in real time, even when your
              connection does not.
            </p>
          </div>
        </section>

        {/* PILLARS (pinned, horizontal) */}
        <section
          id="features"
          className="pillars relative flex min-h-dvh flex-col justify-center py-20"
        >
          <div className="rise px-6 md:px-12">
            <p className="mb-3 text-sm font-bold tracking-widest text-primary uppercase">
              What you get
            </p>
            <h2 className="font-display text-5xl leading-none font-extrabold tracking-tight md:text-7xl">
              <Words text="Built for people," />
              <br />
              <Words text="not feeds." />
            </h2>
          </div>
          <div className="track mt-12 flex flex-col gap-5 px-6 md:w-max md:flex-row md:px-12">
            {PILLARS.map(({ icon: Icon, title, body, status }, i) => (
              <article
                key={title}
                className={`pillar-card glass relative flex w-full flex-col justify-between p-7 md:h-[22rem] md:w-[24rem] ${i % 2 ? 'cut-corner' : 'rounded-[2rem]'}`}
              >
                <div className="flex items-start justify-between">
                  <span className="bg-brand grid size-14 place-items-center rounded-2xl text-white shadow-lg">
                    <Icon className="size-7" />
                  </span>
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-bold tracking-wide uppercase ${status === 'live' ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300' : 'bg-muted text-muted-foreground'}`}
                  >
                    {status === 'live' ? 'Live' : 'Coming soon'}
                  </span>
                </div>
                <div className="mt-8">
                  <h3 className="font-display text-3xl leading-tight font-bold">{title}</h3>
                  <p className="mt-2 text-muted-foreground">{body}</p>
                </div>
              </article>
            ))}
          </div>
        </section>

        {/* PREVIEW */}
        <Section className="demo py-28">
          <div id="preview" className="mx-auto grid max-w-6xl items-center gap-14 lg:grid-cols-2">
            <div className="rise">
              <p className="mb-3 text-sm font-bold tracking-widest text-primary uppercase">
                Feels instant
              </p>
              <h2 className="font-display text-5xl leading-none font-extrabold tracking-tight md:text-7xl">
                <Words text="Conversations" />
                <br />
                <Words text="that keep up." className="text-gradient" />
              </h2>
              <ul className="mt-8 grid gap-3 text-lg text-muted-foreground">
                {[
                  'Typing and presence, live',
                  'Unread counts that stay honest',
                  'Retries that never double-send',
                ].map((line) => (
                  <li key={line} className="flex items-center gap-3">
                    <CheckCheck className="size-5 shrink-0 text-primary" /> {line}
                  </li>
                ))}
              </ul>
            </div>

            <div
              className="demo-shell glass-strong cut-corner mx-auto w-full max-w-sm p-5"
              role="img"
              aria-label="Illustration of a conversation"
            >
              <div className="mb-4 flex items-center gap-3 border-b pb-4">
                <span className="bg-brand grid size-11 place-items-center rounded-full font-display font-bold text-white">
                  L
                </span>
                <div>
                  <p className="font-display font-bold">Launch crew</p>
                  <p className="text-xs text-muted-foreground">Illustrative example</p>
                </div>
              </div>
              <div className="grid gap-2">
                {DEMO.map(({ mine, text }, i) => (
                  <div
                    key={i}
                    className={`demo-bubble max-w-[85%] rounded-2xl px-3.5 py-2 text-sm ${mine ? 'ml-auto rounded-br-md bg-brand text-white' : 'rounded-bl-md bg-[var(--bubble-in)] ring-1 ring-[var(--glass-edge)]'}`}
                  >
                    {text}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </Section>

        {/* CTA */}
        <Section className="cta pb-24">
          <div className="cta-card bg-brand cut-corner animate-pan mx-auto max-w-6xl bg-[length:200%_200%] p-10 text-center text-white md:p-20">
            <h2 className="font-display text-5xl leading-none font-extrabold tracking-tight md:text-8xl">
              Your people
              <br />
              are waiting.
            </h2>
            <p className="mx-auto mt-5 max-w-lg text-lg text-white/90">
              Free to start. Takes a minute.
            </p>
            <Button
              asChild
              size="lg"
              variant="glass"
              className="mt-9 h-14 px-10 text-base font-bold"
            >
              <Link href="/register">
                Create your account <ArrowRight />
              </Link>
            </Button>
          </div>
        </Section>
      </main>

      <footer className="border-t px-6 py-10 md:px-12">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 sm:flex-row">
          <Logo />
          <BackendStatus />
          <p className="text-sm text-muted-foreground">Zevora · Talk like you mean it.</p>
        </div>
      </footer>
    </div>
  );
}
