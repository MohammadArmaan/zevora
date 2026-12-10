// Synthesises the instrumental loops offered in stories, so there is nothing to license:
//   node apps/web/scripts/make-story-music.mjs <output-folder>
// Writes WAV files; convert them to .m4a (e.g. `afconvert -f mp4f -d aac`) into public/music.
import { writeFileSync } from 'node:fs';

const RATE = 44_100;
const BARS = 8;
const hz = (midi) => 440 * 2 ** ((midi - 69) / 12);

// Each chord is MIDI notes; the melody picks from it, one note per half beat ('.' rests).
const TRACKS = {
  sunrise: {
    bpm: 104,
    chords: [
      [60, 64, 67],
      [67, 71, 74],
      [69, 72, 76],
      [65, 69, 72],
    ],
    melody: '0.12.1.2.1.0.21',
    drums: 0.7,
    pad: 0.5,
  },
  midnight: {
    bpm: 76,
    chords: [
      [57, 60, 64],
      [53, 57, 60],
      [60, 64, 67],
      [55, 59, 62],
    ],
    melody: '2...1...0.1.....',
    drums: 0.25,
    pad: 0.8,
  },
  bounce: {
    bpm: 122,
    chords: [
      [62, 65, 69],
      [58, 62, 65],
      [65, 69, 72],
      [60, 64, 67],
    ],
    melody: '00.2.1.00.2.12.',
    drums: 1,
    pad: 0.35,
  },
  rain: {
    bpm: 84,
    chords: [
      [64, 67, 71],
      [60, 64, 67],
      [67, 71, 74],
      [62, 66, 69],
    ],
    melody: '0.1.2.1.0.2.1...',
    drums: 0.15,
    pad: 0.7,
  },
};

function render({ bpm, chords, melody, drums, pad }) {
  const beat = 60 / bpm;
  const length = Math.round(BARS * 4 * beat * RATE);
  const out = new Float32Array(length);
  /** Adds a note; whatever rings past the end wraps round, so the loop is seamless. */
  const add = (start, seconds, wave) => {
    const from = Math.round(start * RATE);
    for (let i = 0; i < seconds * RATE; i++) out[(from + i) % length] += wave(i / RATE);
  };
  const tone = (f, t) => Math.sin(2 * Math.PI * f * t);
  let seed = 7;
  const noise = () => ((seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647) * 2 - 1;

  for (let bar = 0; bar < BARS; bar++) {
    const chord = chords[bar % chords.length];
    const at = bar * 4 * beat;
    for (const note of chord) {
      const f = hz(note);
      add(at, 4 * beat + 0.4, (t) => {
        const swell = Math.min(1, t / 0.5) * Math.min(1, (4 * beat + 0.4 - t) / 0.4);
        return pad * 0.07 * swell * (tone(f, t) + 0.35 * tone(f * 2.003, t));
      });
    }
    for (let b = 0; b < 4; b++) {
      const when = at + b * beat;
      add(when, beat * 0.9, (t) => 0.17 * Math.exp(-3 * t) * tone(hz(chord[0] - 24), t));
      if (b % 2 === 0) {
        add(
          when,
          0.25,
          (t) => drums * 0.45 * Math.exp(-14 * t) * tone(50 + 70 * Math.exp(-30 * t), t),
        );
      } else {
        add(when, 0.18, (t) => drums * 0.12 * Math.exp(-22 * t) * noise());
      }
      add(when + beat / 2, 0.06, (t) => drums * 0.07 * Math.exp(-80 * t) * noise());
    }
    for (let step = 0; step < 8; step++) {
      const pick = melody[(bar * 8 + step) % melody.length];
      if (pick === '.') continue;
      const f = hz(chord[Number(pick)] + 12);
      add(at + (step * beat) / 2, 0.9, (t) => {
        const pluck = Math.min(1, t / 0.008) * Math.exp(-4.5 * t);
        return 0.14 * pluck * (tone(f, t) + 0.25 * tone(f * 3, t) * Math.exp(-6 * t));
      });
    }
  }
  const peak = out.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
  return out.map((v) => (v / peak) * 0.8);
}

function wav(samples) {
  const buffer = Buffer.alloc(44 + samples.length * 2);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + samples.length * 2, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(RATE, 24);
  buffer.writeUInt32LE(RATE * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((v, i) => buffer.writeInt16LE(Math.round(v * 32_767), 44 + i * 2));
  return buffer;
}

const folder = process.argv[2];
if (!folder) throw new Error('usage: node make-story-music.mjs <output-folder>');
for (const [name, track] of Object.entries(TRACKS)) {
  writeFileSync(`${folder}/${name}.wav`, wav(render(track)));
}
