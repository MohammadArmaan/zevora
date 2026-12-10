import { Heading } from './words';

const bubble = 'chat-line w-fit max-w-[85%] rounded-3xl px-4 py-2.5 text-sm shadow-sm md:text-base';
const theirs = `${bubble} glass-strong rounded-bl-md`;
const yours = `${bubble} bg-brand ml-auto rounded-br-md text-white`;

const LINES = [
  { who: 'Maya', mine: false, text: 'Launch is Friday. Everyone good?' },
  { who: 'Arjun', mine: false, text: 'I was good until you said Friday 💀' },
  { who: 'You', mine: true, text: '@zevora what did I miss?' },
  {
    who: 'Zevora AI',
    mine: false,
    text: 'Launch moved to Friday. Maya wants a yes from everyone. Arjun is, as usual, dramatic.',
  },
  { who: 'You', mine: true, text: '@zevora roast Arjun, gently' },
  {
    who: 'Zevora AI',
    mine: false,
    text: 'Arjun treats a deadline like a jump scare. Gently enough? 😌',
  },
];

/** A conversation that plays out as you scroll. */
export function ChatStory() {
  return (
    <section className="chat-story relative flex min-h-dvh items-center overflow-hidden px-6 py-20 md:px-12">
      <div className="mx-auto grid w-full max-w-6xl items-center gap-10 lg:grid-cols-2">
        <div>
          <Heading kicker="Zevora AI" lines={['Tag it in.', 'It gets it.']} />
          <p className="mt-5 max-w-md text-lg text-muted-foreground">
            Mention @zevora for an answer, a summary of what you missed, or a roast. It can also
            suggest replies or finish your sentence, and any chat can switch it off.
          </p>
        </div>
        <ol className="mx-auto grid w-full max-w-md gap-3" aria-label="An example chat">
          {LINES.map((line, i) => (
            <li key={i} className={line.mine ? yours : theirs}>
              <span
                className={`block text-xs font-bold ${line.mine ? 'text-white/80' : 'text-primary'}`}
              >
                {line.who}
              </span>
              {line.text}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
