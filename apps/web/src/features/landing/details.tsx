import {
  Ban,
  CheckCheck,
  Flag,
  EyeOff,
  Palette,
  PenLine,
  Phone,
  Plus,
  Search,
  ShieldCheck,
  Smile,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { Heading } from './words';

const STEPS = [
  {
    title: 'Make your account',
    body: 'Email or Google, then pick a username and one of 36 avatars, or upload your own face.',
  },
  {
    title: 'Find your people',
    body: 'Search by exact username. Nobody can browse a directory to find you.',
  },
  {
    title: 'Make it yours',
    body: 'Wallpapers, accent colours, text size and a different look for any chat.',
  },
  {
    title: 'Bring in help',
    body: 'Add Zevora AI or your own bots where you want them, and nowhere else.',
  },
];

export function HowItWorks() {
  return (
    <section className="steps relative px-6 py-24 md:px-12">
      <div className="mx-auto max-w-3xl">
        <Heading kicker="Getting started" lines={['From zero', 'to group chat.']} />
        <ol className="relative mt-14 grid gap-12 pl-16">
          <span className="absolute top-2 bottom-2 left-5 w-1 rounded-full bg-border" aria-hidden />
          <span
            className="step-line bg-brand absolute top-2 bottom-2 left-5 w-1 origin-top rounded-full"
            aria-hidden
          />
          {STEPS.map((step, i) => (
            <li key={step.title} className="step relative">
              <span className="bg-brand absolute top-0 -left-16 grid size-11 place-items-center rounded-full font-display text-lg font-extrabold text-white ring-8 ring-background">
                {i + 1}
              </span>
              <h3 className="font-display text-2xl font-bold">{step.title}</h3>
              <p className="mt-1 text-muted-foreground">{step.body}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/** Real limits from the app, counted up on screen. */
const NUMBERS = [
  { value: 256, label: 'people in one group' },
  { value: 36, label: 'avatars to pick from' },
  { value: 24, label: 'hours a story lasts' },
  { value: 15, label: 'minutes to fix a typo' },
];

export function Numbers() {
  return (
    <section className="bg-brand animate-pan bg-[length:200%_200%] px-6 py-20 text-white md:px-12">
      <dl className="pop-group mx-auto grid max-w-6xl grid-cols-2 gap-10 text-center md:grid-cols-4">
        {NUMBERS.map((n) => (
          <div key={n.label} className="flex flex-col">
            <dt className="order-2 mt-2 text-sm font-medium text-white/90 md:text-base">
              {n.label}
            </dt>
            <dd className="count font-display text-6xl font-extrabold tracking-tight md:text-8xl">
              {n.value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

const EVERYTHING: { icon: LucideIcon; title: string; items: string[] }[] = [
  {
    icon: CheckCheck,
    title: 'Messaging',
    items: [
      'Delivered and read ticks',
      'Typing and presence',
      'Replies, reactions, edits',
      'Delete for everyone',
      'Forwarding and link previews',
    ],
  },
  {
    icon: Smile,
    title: 'Share anything',
    items: [
      'Photos, videos, documents',
      'Voice notes',
      'Location and contacts',
      'Polls and events',
      'Stickers, GIFs and memes',
    ],
  },
  {
    icon: Users,
    title: 'Groups',
    items: [
      'Owners and admins',
      'Admin-only messaging',
      'Who can add or edit',
      '@mentions',
      'Catch me up on what you missed',
    ],
  },
  {
    icon: Phone,
    title: 'Calls',
    items: [
      'Voice and video',
      'Group calls',
      'Screen sharing',
      'Call history in the chat',
      'Notes written for you',
    ],
  },
  {
    icon: PenLine,
    title: 'Stories',
    items: [
      'Photo, video and text',
      'Music and filters',
      'Reply by message',
      'See who viewed',
      'Gone in a day',
    ],
  },
  {
    icon: Palette,
    title: 'Your way',
    items: [
      'Light and dark',
      'Nine accent colours',
      'Per-chat wallpapers',
      'Text size and spacing',
      'Sounds and notifications',
    ],
  },
];

export function Everything() {
  return (
    <section id="everything" className="relative scroll-mt-24 px-6 py-24 md:px-12">
      <div className="mx-auto max-w-6xl">
        <Heading kicker="The full list" lines={['Everything', 'in the box.']} />
        <div className="pop-group mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {EVERYTHING.map(({ icon: Icon, title, items }) => (
            <article key={title} className="glass rounded-3xl p-6">
              <h3 className="flex items-center gap-3 font-display text-xl font-bold">
                <span className="bg-brand grid size-10 place-items-center rounded-2xl text-white">
                  <Icon className="size-5" aria-hidden />
                </span>
                {title}
              </h3>
              <ul className="mt-4 grid gap-1.5 text-sm text-muted-foreground">
                {items.map((item) => (
                  <li key={item} className="flex gap-2">
                    <span className="text-primary" aria-hidden>
                      ✦
                    </span>
                    {item}
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

const SAFETY: { icon: LucideIcon; title: string; body: string }[] = [
  { icon: Ban, title: 'Block', body: 'No messages, calls, stories or “online” between you.' },
  { icon: Flag, title: 'Report', body: 'Say why. Their recent messages go with the report.' },
  { icon: PenLine, title: 'Nickname', body: 'Rename anyone for yourself. They never see it.' },
  { icon: EyeOff, title: 'Go quiet', body: 'Hide last seen and turn read receipts off.' },
  { icon: Search, title: 'Not searchable', body: 'Only your exact username finds you.' },
  { icon: ShieldCheck, title: 'Your devices', body: 'See where you are signed in and sign out.' },
];

export function Safety() {
  return (
    <section id="safety" className="relative scroll-mt-24 px-6 py-24 md:px-12">
      <div className="mx-auto max-w-6xl">
        <Heading kicker="Safety" lines={['You decide', 'who gets in.']} />
        <ul className="pop-group mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {SAFETY.map(({ icon: Icon, title, body }) => (
            <li key={title} className="flex gap-4 rounded-3xl border p-5">
              <Icon className="mt-1 size-6 shrink-0 text-primary" aria-hidden />
              <div>
                <h3 className="font-display text-lg font-bold">{title}</h3>
                <p className="text-sm text-muted-foreground">{body}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

const QUESTIONS = [
  ['Is it free?', 'Yes, everything on this page is free to use today.'],
  ['Do I need to install anything?', 'No. Zevora runs in your browser, on a phone or a computer.'],
  [
    'Does the AI read all my chats?',
    'It reads a chat when someone there asks it for something, or when you have switched on a feature that needs it. People who manage a chat can turn it off.',
  ],
  ['Are calls recorded?', 'Not by default. Call notes work only for people who agree to be heard.'],
  ['Can I use my own music in stories?', 'Yes, or pick one of the built-in loops.'],
] as const;

export function Faq() {
  return (
    <section className="relative px-6 py-24 md:px-12">
      <div className="mx-auto max-w-3xl">
        <Heading kicker="Questions" lines={['Asked', 'and answered.']} />
        <div className="pop-group mt-10 grid gap-3">
          {QUESTIONS.map(([question, answer]) => (
            <details key={question} className="glass group rounded-3xl px-6 py-4">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-display text-lg font-bold">
                {question}
                <Plus
                  className="size-5 shrink-0 text-primary transition-transform group-open:rotate-45"
                  aria-hidden
                />
              </summary>
              <p className="mt-3 text-muted-foreground">{answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
