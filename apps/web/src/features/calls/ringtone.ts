/**
 * Zevora's own ring: a short, soft marimba-like phrase made with WebAudio (nothing to ship),
 * so a Zevora call sounds like Zevora and not like the phone's default tone.
 */
let context: AudioContext | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

// E5 G5 B5 E6 · B5 G5 B5 — note frequency and when it starts (seconds) within one phrase.
const PHRASE: ReadonlyArray<readonly [number, number]> = [
  [659.25, 0],
  [783.99, 0.18],
  [987.77, 0.36],
  [1318.51, 0.54],
  [987.77, 1.0],
  [783.99, 1.18],
  [987.77, 1.36],
];
const LOOP_MS = 3200;

function note(ctx: AudioContext, at: number, freq: number) {
  // A soft body (sine) plus a quieter octave above (triangle) gives a mallet-like bell.
  for (const [type, ratio, level] of [
    ['sine', 1, 0.16],
    ['triangle', 2, 0.05],
  ] as const) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq * ratio;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(level, at + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.55);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + 0.6);
  }
}

export function startRingtone() {
  stopRingtone();
  try {
    context ??= new AudioContext();
    const ctx = context;
    void ctx.resume();
    const ring = () => {
      const now = ctx.currentTime + 0.02;
      for (const [freq, offset] of PHRASE) note(ctx, now + offset, freq);
    };
    ring();
    timer = setInterval(ring, LOOP_MS);
  } catch {
    // Autoplay can be blocked until the user interacts; the visual ring still shows.
  }
}

export function stopRingtone() {
  if (timer) clearInterval(timer);
  timer = null;
}
