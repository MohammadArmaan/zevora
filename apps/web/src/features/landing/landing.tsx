'use client';

import { LegalLinks } from '@/features/legal/legal-links';
import { useGSAP } from '@gsap/react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import {
  ArrowRight,
  AudioLines,
  Bot,
  CircleDashed,
  Sparkles,
  Sticker,
  Users,
  Video,
} from 'lucide-react';
import { MotionConfig } from 'motion/react';
import Image from 'next/image';
import Link from 'next/link';
import { useRef, type ReactNode } from 'react';
import { BentoGrid, BentoItem } from '@/components/aceternity/bento-grid';
import { Card3D } from '@/components/aceternity/card-3d';
import { ContainerScroll } from '@/components/aceternity/container-scroll';
import { Spotlight } from '@/components/aceternity/spotlight';
import { Logo } from '@/components/brand/logo';
import { ThemeToggle } from '@/components/theme-toggle';
import { Button } from '@/components/ui/button';
import { BackendStatus } from '@/features/system/backend-status';
import { useAuthStore } from '@/stores/auth-store';
import { BotRail } from './bot-rail';
import { ChatStory } from './chat-story';
import { Everything, Faq, HowItWorks, Numbers, Safety } from './details';
import { Words } from './words';

gsap.registerPlugin(useGSAP, ScrollTrigger);

const MARQUEE = ['Chats', 'Calls', 'Stories', 'Groups', 'Bots', 'Memes', 'Yours'];

/** Screenshots of the app itself, with made-up people. */
function Phone({
  src,
  alt,
  className = '',
  preload = false,
}: {
  src: string;
  alt: string;
  className?: string;
  preload?: boolean;
}) {
  return (
    <div
      className={`rounded-[2.2rem] border border-white/10 bg-neutral-900 p-2 shadow-2xl ${className}`}
    >
      <Image
        src={src}
        alt={alt}
        width={585}
        height={1266}
        sizes="(min-width: 1024px) 300px, 60vw"
        preload={preload}
        className="h-auto w-full rounded-[1.75rem]"
      />
    </div>
  );
}

/** A little scene for a feature card, drawn with the app's own colours. */
function Scene({ children }: { children: ReactNode }) {
  return (
    <div className="grid size-full place-content-center gap-2 bg-primary/10 p-4" aria-hidden>
      {children}
    </div>
  );
}

const bubble = 'w-fit max-w-60 rounded-2xl px-3.5 py-2 text-sm shadow-sm';
const theirs = `${bubble} rounded-bl-md bg-background`;
const yours = `${bubble} ml-auto rounded-br-md bg-brand text-white`;

const SHOWCASE = [
  {
    src: '/landing/phone-chat.webp',
    alt: 'A conversation in Zevora on a phone',
    title: 'Chats that fit your thumb',
    body: 'A full-width message box, ticks, typing and presence.',
  },
  {
    src: '/landing/phone-stories.webp',
    alt: 'The Stories tab, with stories from three people',
    title: 'Stories for a day',
    body: 'Photos, videos, words and filters, gone after 24 hours.',
  },
  {
    src: '/landing/phone-story.webp',
    alt: 'A story playing with music and a reply box',
    title: 'With a soundtrack',
    body: 'Pick a built-in loop or bring your own song.',
  },
];

function Section({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={`relative px-6 md:px-12 ${className ?? ''}`}>{children}</section>;
}

export function Landing() {
  const root = useRef<HTMLDivElement>(null);
  const status = useAuthStore((s) => s.status);
  const signedIn = status === 'authenticated';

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

        const media = gsap.matchMedia();

        // Chat story: wide screens pin and play it; small ones reveal line by line.
        media.add('(min-width: 1024px)', () => {
          gsap.from('.chat-line', {
            y: 50,
            opacity: 0,
            scale: 0.92,
            stagger: 1,
            duration: 0.8,
            scrollTrigger: {
              trigger: '.chat-story',
              start: 'top top',
              end: '+=130%',
              scrub: 0.5,
              pin: true,
            },
          });

          const track = document.querySelector<HTMLElement>('.rail-track');
          if (!track) return;
          const distance = () => Math.max(0, track.offsetWidth - window.innerWidth);
          gsap.to(track, {
            x: () => -distance(),
            ease: 'none',
            scrollTrigger: {
              trigger: '.rail',
              start: 'top top',
              end: () => `+=${distance()}`,
              scrub: 0.5,
              pin: true,
              invalidateOnRefresh: true,
            },
          });
        });
        media.add('(max-width: 1023px)', () => {
          gsap.utils.toArray<HTMLElement>('.chat-line, .rail-track > li').forEach((el) => {
            gsap.from(el, {
              y: 40,
              opacity: 0,
              duration: 0.6,
              scrollTrigger: { trigger: el, start: 'top 90%' },
            });
          });
        });

        // The line between the steps draws itself.
        gsap.from('.step-line', {
          scaleY: 0,
          ease: 'none',
          scrollTrigger: { trigger: '.steps ol', start: 'top 70%', end: 'bottom 60%', scrub: true },
        });
        gsap.utils.toArray<HTMLElement>('.step').forEach((step) => {
          gsap.from(step, {
            x: 40,
            opacity: 0,
            duration: 0.7,
            scrollTrigger: { trigger: step, start: 'top 80%' },
          });
        });

        gsap.utils.toArray<HTMLElement>('.pop-group').forEach((group) => {
          gsap.from(group.children, {
            y: 50,
            opacity: 0,
            duration: 0.7,
            stagger: 0.08,
            ease: 'power3.out',
            scrollTrigger: { trigger: group, start: 'top 85%' },
          });
        });
        gsap.utils.toArray<HTMLElement>('.count').forEach((el) => {
          gsap.from(el, {
            textContent: 0,
            snap: { textContent: 1 },
            duration: 1.6,
            ease: 'power2.out',
            scrollTrigger: { trigger: el, start: 'top 85%' },
          });
        });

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

        // CTA: shape snaps in from the side.
        gsap.from('.cta-card', {
          y: 80,
          opacity: 0,
          scale: 0.94,
          ease: 'power3.out',
          scrollTrigger: { trigger: '.cta', start: 'top 80%', end: 'top 45%', scrub: true },
        });
      });

      return () => mm.revert();
    },
    { scope: root },
  );

  return (
    <MotionConfig reducedMotion="user">
      <div ref={root} className="overflow-x-clip">
        {/* NAV */}
        <header className="nav glass fixed inset-x-3 top-3 z-50 mx-auto flex max-w-6xl items-center justify-between rounded-full py-2 pr-2 pl-5 transition-shadow [&.nav-scrolled]:shadow-xl">
          <Logo />
          <nav
            aria-label="Primary"
            className="hidden items-center gap-7 text-sm font-medium text-muted-foreground md:flex"
          >
            <a href="#preview" className="hover:text-foreground">
              The app
            </a>
            <a href="#features" className="hover:text-foreground">
              Features
            </a>
            <a href="#bots" className="hover:text-foreground">
              Bots
            </a>
            <a href="#stories" className="hover:text-foreground">
              Stories
            </a>
            <a href="#safety" className="hover:text-foreground">
              Safety
            </a>
          </nav>
          <div className="flex items-center gap-2">
            <ThemeToggle />
            {signedIn ? (
              <Button asChild variant="brand">
                <Link href="/app">Open Zevora</Link>
              </Button>
            ) : (
              <>
                {/* Held back until we know there is no session, so it never flashes. */}
                <Button
                  asChild
                  variant="ghost"
                  className={`hidden sm:inline-flex ${status === 'loading' ? 'invisible' : ''}`}
                >
                  <Link href="/login">Sign in</Link>
                </Button>
                <Button asChild variant="brand">
                  <Link href="/register">Get started</Link>
                </Button>
              </>
            )}
          </div>
        </header>

        <main>
          {/* HERO */}
          <Section className="hero relative flex min-h-dvh items-center overflow-hidden pt-28 pb-16">
            <Spotlight />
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
                  <span className="size-2 rounded-full bg-brand animate-ring" /> Chats, calls and
                  stories
                </p>
                <h1 className="font-display text-[clamp(2.75rem,6vw,5.5rem)] leading-[0.95] font-extrabold tracking-tight">
                  <Words text="Talk like" />
                  <br />
                  <Words text="you mean it." className="text-gradient" />
                </h1>
                <p className="hero-fade mt-7 max-w-xl text-lg text-balance text-muted-foreground md:text-xl">
                  Personal and professional conversations in one bold place, with stories, calls and
                  an assistant that takes the notes.
                </p>
                <div className="hero-fade mt-9 flex flex-wrap items-center gap-3">
                  <Button asChild size="lg" variant="brand" className="h-13 px-8 text-base">
                    <Link href={signedIn ? '/app' : '/register'}>
                      {signedIn ? 'Open your chats' : 'Start chatting'} <ArrowRight />
                    </Link>
                  </Button>
                  {signedIn ? null : (
                    <Button asChild size="lg" variant="glass" className="h-13 px-8 text-base">
                      <Link href="/login">I have an account</Link>
                    </Button>
                  )}
                </div>
              </div>

              {/* Real screens, with a couple of fragments drifting past */}
              <div className="relative mx-auto w-full max-w-md">
                <div
                  className="parallax cut-arch animate-pan absolute inset-x-6 inset-y-8 bg-brand bg-[length:200%_200%] opacity-90"
                  data-speed="-8"
                  aria-hidden
                />
                <Card3D className="relative mx-auto w-[62%]">
                  <Phone
                    src="/landing/phone-chat.webp"
                    alt="A Zevora chat about a launch"
                    preload
                  />
                  <div
                    className="card-lift hero-bubble glass-strong absolute top-[8%] -left-[38%] rounded-3xl rounded-bl-md px-4 py-3 text-sm font-medium shadow-xl max-sm:-left-[26%]"
                    aria-hidden
                  >
                    Shipping it Friday 🚀
                  </div>
                  <div
                    className="card-lift hero-bubble glass-strong absolute -right-[26%] bottom-[16%] flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-semibold shadow-xl max-sm:-right-[18%]"
                    aria-hidden
                  >
                    <span className="grid size-6 place-items-center rounded-full bg-brand text-white">
                      <Users className="size-3.5" />
                    </span>
                    Launch crew
                  </div>
                </Card3D>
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

          {/* THE APP */}
          <section id="preview">
            <ContainerScroll
              title={
                <>
                  <p className="mb-3 text-sm font-bold tracking-widest text-primary uppercase">
                    Feels instant
                  </p>
                  <h2 className="rise font-display text-4xl leading-none font-extrabold tracking-tight md:text-7xl">
                    <Words text="Conversations" />
                    <br />
                    <Words text="that keep up." className="text-gradient" />
                  </h2>
                </>
              }
            >
              <Image
                src="/landing/desktop-chat.webp"
                alt="Zevora on a computer: the chat list beside an open conversation"
                width={1600}
                height={1000}
                sizes="(min-width: 1024px) 1000px, 95vw"
                className="h-auto w-full"
              />
            </ContainerScroll>
          </section>

          {/* CUT-OUT REVEAL */}
          <section
            id="why"
            className="reveal relative grid h-dvh place-items-center overflow-hidden"
          >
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

          <ChatStory />

          {/* FEATURES */}
          <Section className="py-24">
            <div id="features" className="rise mx-auto mb-12 max-w-6xl scroll-mt-28">
              <p className="mb-3 text-sm font-bold tracking-widest text-primary uppercase">
                What you get
              </p>
              <h2 className="font-display text-5xl leading-none font-extrabold tracking-tight md:text-7xl">
                <Words text="Built for people," />
                <br />
                <Words text="not feeds." />
              </h2>
            </div>
            <BentoGrid>
              <BentoItem
                className="md:col-span-2"
                icon={<CircleDashed className="size-5 text-primary" />}
                title="Stories with music"
                description="Share a photo, video or a few words for 24 hours, and see who looked."
                header={
                  <Image
                    src="/landing/desktop-stories.webp"
                    alt="The Stories page"
                    fill
                    sizes="(min-width: 768px) 700px, 90vw"
                    className="object-cover object-top transition-transform duration-500 group-hover/bento:scale-105"
                  />
                }
              />
              <BentoItem
                icon={<Video className="size-5 text-primary" />}
                title="Calls and screen share"
                description="Voice and video, one to one or as a group."
                header={
                  <Scene>
                    <div className="flex gap-3">
                      {['AM', 'ZK', 'MR'].map((who) => (
                        <span
                          key={who}
                          className="grid size-16 place-items-center rounded-2xl bg-neutral-900 font-display font-bold text-white ring-2 ring-primary/60"
                        >
                          {who}
                        </span>
                      ))}
                    </div>
                  </Scene>
                }
              />
              <BentoItem
                icon={<AudioLines className="size-5 text-primary" />}
                title="Call notes"
                description="Ask a bot to write up the meeting. Only people who agree are heard."
                header={
                  <Scene>
                    <p className={theirs}>📝 Decided: release on Friday</p>
                    <p className={theirs}>To do: Priya writes the tests</p>
                  </Scene>
                }
              />
              <BentoItem
                icon={<Sparkles className="size-5 text-primary" />}
                title="Zevora AI"
                description="Tag @zevora for a reply, a summary of what you missed, or a roast."
                header={
                  <Scene>
                    <p className={yours}>@zevora what did I miss?</p>
                    <p className={theirs}>✨ A launch date, and Arjun’s terrible pun.</p>
                  </Scene>
                }
              />
              <BentoItem
                icon={<Bot className="size-5 text-primary" />}
                title="Bots you design"
                description="An exam helper here, a code mentor there, each tuned for its chat."
                header={
                  <Scene>
                    <p className={yours}>@exam_bot explain joins?</p>
                    <p className={theirs}>📚 Sure. Start with two tables…</p>
                  </Scene>
                }
              />
              <BentoItem
                className="md:col-span-2"
                icon={<Users className="size-5 text-primary" />}
                title="Groups with real controls"
                description="Admins, announcement-only mode, and finding people only by exact username."
                header={
                  <Scene>
                    <p className={theirs}>Maya made Arjun an admin</p>
                    <p className={theirs}>Only admins can send messages</p>
                  </Scene>
                }
              />
              <BentoItem
                icon={<Sticker className="size-5 text-primary" />}
                title="Stickers, GIFs, memes"
                description="Make your own, or import a sticker pack."
                header={
                  <Scene>
                    <p className="text-center text-6xl">🔥 😂 💀</p>
                  </Scene>
                }
              />
            </BentoGrid>
          </Section>

          <BotRail />
          <HowItWorks />

          {/* PHONES */}
          <Section className="pb-24">
            <div id="stories" className="rise mx-auto mb-14 max-w-6xl scroll-mt-28 text-center">
              <h2 className="font-display text-4xl leading-none font-extrabold tracking-tight md:text-7xl">
                <Words text="Made for" /> <Words text="your pocket." className="text-gradient" />
              </h2>
            </div>
            <div className="mx-auto grid max-w-5xl gap-14 md:grid-cols-3 md:gap-8">
              {SHOWCASE.map((item, i) => (
                <figure
                  key={item.src}
                  className={`mx-auto max-w-[17rem] text-center ${i === 1 ? 'md:mt-12' : ''}`}
                >
                  <Card3D>
                    <Phone src={item.src} alt={item.alt} />
                  </Card3D>
                  <figcaption className="mt-5">
                    <span className="block font-display text-xl font-bold">{item.title}</span>
                    <span className="mt-1 block text-sm text-muted-foreground">{item.body}</span>
                  </figcaption>
                </figure>
              ))}
            </div>
          </Section>

          {/* CTA */}
          <Numbers />
          <Everything />
          <Safety />
          <Faq />

          <Section className="cta pb-24">
            <div className="cta-card bg-brand cut-corner animate-pan mx-auto max-w-6xl bg-[length:200%_200%] p-10 text-center text-white md:p-20">
              <h2 className="font-display text-5xl leading-none font-extrabold tracking-tight md:text-8xl">
                Your people
                <br />
                are waiting.
              </h2>
              <p className="mx-auto mt-5 max-w-lg text-lg text-white/90">
                {signedIn ? 'Pick up where you left off.' : 'Free to start. Takes a minute.'}
              </p>
              <Button
                asChild
                size="lg"
                variant="glass"
                className="mt-9 h-14 px-10 text-base font-bold"
              >
                <Link href={signedIn ? '/app' : '/register'}>
                  {signedIn ? 'Open Zevora' : 'Create your account'} <ArrowRight />
                </Link>
              </Button>
            </div>
          </Section>
        </main>

        <footer className="border-t px-6 py-10 md:px-12">
          <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 sm:flex-row">
            <Logo />
            <BackendStatus />
            <p className="text-center text-sm text-muted-foreground sm:text-right">
              Zevora · Talk like you mean it.
              <span className="block">
                Built by <span className="font-semibold text-foreground">Mohammad Armaan</span>
              </span>
            </p>
          </div>
          <div className="mx-auto mt-6 max-w-6xl">
            <LegalLinks />
          </div>
        </footer>
      </div>
    </MotionConfig>
  );
}
