/**
 * Zevora's own ring: a short, soft marimba-like phrase made in code (nothing to ship), so a
 * Zevora call sounds like Zevora and not like the phone's default tone.
 *
 * It plays through an <audio> element rather than WebAudio: iPhones mute WebAudio when the
 * silent switch is on, and browsers only allow sound after the person has touched the page, so
 * `armRingtone` unlocks it on the first tap or key press. A WebAudio copy is the fallback.
 */
let audio: HTMLAudioElement | null = null;
let context: AudioContext | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
let armed = false;

// E5 G5 B5 E6 · B5 G5 B5 — frequency and start time (seconds) of each note in one phrase.
const PHRASE: ReadonlyArray<readonly [number, number]> = [
  [659.25, 0],
  [783.99, 0.18],
  [987.77, 0.36],
  [1318.51, 0.54],
  [987.77, 1.0],
  [783.99, 1.18],
  [987.77, 1.36],
];
const LOOP_SECONDS = 3.2;
const NOTE_SECONDS = 0.6;

/** One loop of the ring as a WAV file, built in memory. */
function makeWav(): string {
  const rate = 22_050;
  const samples = new Int16Array(Math.floor(rate * LOOP_SECONDS));
  for (const [freq, start] of PHRASE) {
    const from = Math.floor(start * rate);
    const length = Math.floor(NOTE_SECONDS * rate);
    for (let i = 0; i < length && from + i < samples.length; i++) {
      const t = i / rate;
      // Quick soft attack, then a bell-like decay; an octave above adds the mallet bite.
      const envelope = Math.min(1, t / 0.012) * Math.exp(-t * 6.5);
      const tone = Math.sin(2 * Math.PI * freq * t) + 0.3 * Math.sin(2 * Math.PI * freq * 2 * t);
      const mixed = (samples[from + i] ?? 0) + tone * envelope * 9_000;
      samples[from + i] = Math.max(-32_768, Math.min(32_767, mixed));
    }
  }
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const text = (offset: number, value: string) =>
    [...value].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => view.setInt16(44 + i * 2, s, true));
  return URL.createObjectURL(new Blob([buffer], { type: 'audio/wav' }));
}

function element(): HTMLAudioElement {
  if (!audio) {
    audio = new Audio(makeWav());
    audio.loop = true;
    audio.preload = 'auto';
  }
  return audio;
}

/**
 * Call once when the app starts. The first tap or key press afterwards unlocks sound, so a call
 * that arrives later can ring even though no one is touching the screen.
 */
export function armRingtone() {
  if (armed || typeof window === 'undefined') return;
  armed = true;
  const unlock = () => {
    for (const type of ['pointerdown', 'keydown', 'touchend']) {
      window.removeEventListener(type, unlock, true);
    }
    try {
      const el = element();
      el.muted = true;
      void el
        .play()
        .then(() => {
          el.pause();
          el.currentTime = 0;
          el.muted = false;
        })
        .catch(() => {
          el.muted = false;
        });
      context ??= new AudioContext();
      void context.resume();
    } catch {
      // Without sound the on-screen ring still works.
    }
  };
  for (const type of ['pointerdown', 'keydown', 'touchend']) {
    window.addEventListener(type, unlock, { capture: true });
  }
}

function webAudioNote(ctx: AudioContext, at: number, freq: number) {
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

function fallbackRing() {
  try {
    context ??= new AudioContext();
    const ctx = context;
    void ctx.resume();
    const ring = () => {
      const now = ctx.currentTime + 0.02;
      for (const [freq, offset] of PHRASE) webAudioNote(ctx, now + offset, freq);
    };
    ring();
    timer = setInterval(ring, LOOP_SECONDS * 1000);
  } catch {
    // Autoplay blocked; the visual ring still shows.
  }
}

export function startRingtone() {
  stopRingtone();
  // Android buzzes with the ring (iPhones ignore this).
  try {
    navigator.vibrate?.([700, 300, 700, 300, 700, 300, 700, 1200, 700, 300, 700]);
  } catch {
    // Vibration is a bonus.
  }
  try {
    const el = element();
    el.currentTime = 0;
    el.muted = false;
    void el.play().catch(() => fallbackRing());
  } catch {
    fallbackRing();
  }
}

export function stopRingtone() {
  if (timer) clearInterval(timer);
  timer = null;
  try {
    audio?.pause();
    navigator.vibrate?.(0);
  } catch {
    // Nothing playing.
  }
}
