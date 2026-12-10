import { Heading } from './words';

const BOTS = [
  {
    emoji: '✨',
    name: 'Zevora AI',
    ask: '@zevora settle this: tea or coffee?',
    reply: 'Coffee. Tea is just hot leaf water with a PR team.',
    body: 'Built in. Chill or roast, your pick.',
  },
  {
    emoji: '📚',
    name: 'Exam helper',
    ask: '@exam_bot explain deadlock',
    reply: 'Two people, two keys, each waiting for the other one.',
    body: 'Set it up for your study group, with your syllabus as notes.',
  },
  {
    emoji: '💻',
    name: 'Code mentor',
    ask: '@mentor why is this undefined?',
    reply: 'You read it before the promise resolved. Await it.',
    body: 'A patient reviewer who only lives in your dev chat.',
  },
  {
    emoji: '📝',
    name: 'Note taker',
    ask: 'Call ended · 24 min',
    reply: 'Decided: ship Friday. Priya writes tests. Next call Monday.',
    body: 'Sits in on calls when people agree, then posts the notes.',
  },
  {
    emoji: '🙋',
    name: 'Reply for me',
    ask: 'You free tonight?',
    reply: 'Auto-reply: they are heads down until 7, will get back to you.',
    body: 'When you are busy, it answers for you and says it did.',
  },
  {
    emoji: '🛠️',
    name: 'Your own',
    ask: '“A bot that plans our weekend trips”',
    reply: 'Drafted: name, @handle, personality. Add it to a chat.',
    body: 'Describe the job in one line and AI drafts the bot.',
  },
];

/** On wide screens the cards slide sideways while the page is pinned. */
export function BotRail() {
  return (
    <section
      id="bots"
      className="rail relative overflow-hidden bg-foreground/[0.03] py-20 lg:flex lg:min-h-dvh lg:flex-col lg:justify-center"
    >
      <div className="mx-auto mb-10 w-full max-w-6xl px-6">
        <Heading kicker="Bots" lines={['A teammate', 'for every chat.']} />
        <p className="mt-5 max-w-xl text-lg text-muted-foreground">
          Each chat gets its own bots, with its own instructions. Call one by its @handle or reply
          to it.
        </p>
      </div>
      <ul className="rail-track grid gap-5 px-6 sm:grid-cols-2 lg:flex lg:w-max lg:px-[max(1.5rem,calc((100vw-72rem)/2))] motion-reduce:lg:grid motion-reduce:lg:w-full motion-reduce:lg:grid-cols-3">
        {BOTS.map((bot) => (
          <li
            key={bot.name}
            className="glass flex flex-col gap-3 rounded-[2rem] p-6 lg:w-[22rem] motion-reduce:lg:w-auto"
          >
            <span className="grid size-14 place-items-center rounded-2xl bg-primary/10 text-3xl">
              {bot.emoji}
            </span>
            <h3 className="font-display text-2xl font-bold">{bot.name}</h3>
            <p className="text-sm text-muted-foreground">{bot.body}</p>
            <div className="mt-auto grid gap-2 pt-3 text-sm">
              <p className="bg-brand ml-auto w-fit max-w-[90%] rounded-2xl rounded-br-md px-3.5 py-2 text-white">
                {bot.ask}
              </p>
              <p className="w-fit max-w-[90%] rounded-2xl rounded-bl-md bg-background px-3.5 py-2 shadow-sm">
                {bot.reply}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
