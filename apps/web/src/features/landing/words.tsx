/** Each word sits in a clipping mask so it can slide up out of "nothing". */
export function Words({ text, className }: { text: string; className?: string }) {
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

export function Heading({ kicker, lines }: { kicker: string; lines: [string, string] }) {
  return (
    <div className="rise">
      <p className="mb-3 text-sm font-bold tracking-widest text-primary uppercase">{kicker}</p>
      <h2 className="font-display text-4xl leading-none font-extrabold tracking-tight md:text-6xl">
        <Words text={lines[0]} />
        <br />
        <Words text={lines[1]} className="text-gradient" />
      </h2>
    </div>
  );
}
