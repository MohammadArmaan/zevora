/** A soft two-beat ring made with WebAudio, so there is no audio asset to ship. */
let context: AudioContext | null = null;
let timer: ReturnType<typeof setInterval> | null = null;

function beep(ctx: AudioContext, at: number, freq: number) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(0.12, at + 0.03);
  gain.gain.linearRampToValueAtTime(0, at + 0.28);
  osc.connect(gain).connect(ctx.destination);
  osc.start(at);
  osc.stop(at + 0.3);
}

export function startRingtone() {
  stopRingtone();
  try {
    context ??= new AudioContext();
    const ctx = context;
    void ctx.resume();
    const ring = () => {
      const now = ctx.currentTime;
      beep(ctx, now, 880);
      beep(ctx, now + 0.35, 660);
    };
    ring();
    timer = setInterval(ring, 2200);
  } catch {
    // Autoplay can be blocked until the user interacts; the visual ring still shows.
  }
}

export function stopRingtone() {
  if (timer) clearInterval(timer);
  timer = null;
}
