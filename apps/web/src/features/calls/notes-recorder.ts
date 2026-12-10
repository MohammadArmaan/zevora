export type Mic = () => { track: MediaStreamTrack; muted: boolean } | null;

const TICK_MS = 200;
/** Pieces are cut at the first pause after this long, and always by the maximum. */
const MIN_PIECE_MS = 20_000;
const MAX_PIECE_MS = 35_000;
/** Loudness (RMS, 0–1) that counts as someone talking. */
const VOICE_LEVEL = 0.015;
const VOICE_TICKS = 3;

/**
 * Records your own microphone in short, complete pieces and hands over the ones with speech
 * in them. Silence and muted time are never sent. Returns a function that stops and flushes.
 */
export function recordSpeech(getMic: Mic, onPiece: (audio: Blob, at: number) => void): () => void {
  const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/mp4';
  const context = new AudioContext();
  void context.resume();
  const analyser = context.createAnalyser();
  const samples = new Float32Array(analyser.fftSize);
  let source: MediaStreamAudioSourceNode | undefined;
  let current:
    { recorder: MediaRecorder; track: MediaStreamTrack; at: number; heard: number } | undefined;

  const cut = () => {
    const recorder = current?.recorder;
    current = undefined;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
  };

  const begin = (track: MediaStreamTrack) => {
    const stream = new MediaStream([track]);
    source?.disconnect();
    source = context.createMediaStreamSource(stream);
    source.connect(analyser);
    const recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32_000 });
    const piece = { recorder, track, at: Date.now(), heard: 0 };
    const parts: Blob[] = [];
    recorder.ondataavailable = (event) => parts.push(event.data);
    // Also fires on its own when the call ends and the microphone is released.
    recorder.onstop = () => {
      if (piece.heard >= VOICE_TICKS && parts.length) {
        onPiece(new Blob(parts, { type: mimeType }), piece.at);
      }
    };
    recorder.onerror = () => cut();
    recorder.start(1_000);
    current = piece;
  };

  const timer = setInterval(() => {
    const mic = getMic();
    if (!mic || mic.muted || mic.track.readyState !== 'live') return cut();
    if (current && current.track !== mic.track) cut();
    if (!current) begin(mic.track);
    analyser.getFloatTimeDomainData(samples);
    const level = Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length);
    const talking = level > VOICE_LEVEL;
    if (talking) current!.heard++;
    const length = Date.now() - current!.at;
    if (length >= MAX_PIECE_MS || (length >= MIN_PIECE_MS && !talking)) cut();
  }, TICK_MS);

  return () => {
    clearInterval(timer);
    cut();
    void context.close();
  };
}
