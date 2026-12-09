'use client';

import { VOICE_NOTE_MAX_MS } from '@zevora/contracts';
import { SendHorizontal, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { formatDuration } from '../media';

const BARS = 28;

function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  return ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((t) =>
    MediaRecorder.isTypeSupported(t),
  );
}

export const canRecordAudio = () =>
  typeof navigator !== 'undefined' &&
  !!navigator.mediaDevices?.getUserMedia &&
  typeof MediaRecorder !== 'undefined';

/**
 * Records from the microphone while mounted. "Send" stops and hands back the file; cancel (or
 * unmounting) discards everything and releases the microphone.
 */
export function VoiceRecorder({
  onSend,
  onCancel,
  onError,
}: {
  onSend: (file: File, durationMs: number) => void;
  onCancel: () => void;
  onError: (message: string) => void;
}) {
  const [elapsed, setElapsed] = useState(0);
  const [levels, setLevels] = useState<number[]>(() => Array(BARS).fill(0.08));
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const chunks = useRef<Blob[]>([]);
  const startedAt = useRef(0);
  const discard = useRef(false);
  const sendOnStop = useRef<((file: File, ms: number) => void) | null>(null);

  const callbacks = useRef({ onCancel, onError });
  useEffect(() => {
    callbacks.current = { onCancel, onError };
  });

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    let audioContext: AudioContext | undefined;

    (async () => {
      try {
        const media = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (cancelled) return media.getTracks().forEach((t) => t.stop());
        stream.current = media;
        const mimeType = pickMimeType();
        const rec = new MediaRecorder(media, mimeType ? { mimeType } : undefined);
        recorder.current = rec;
        rec.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
        rec.onstop = () => {
          media.getTracks().forEach((t) => t.stop());
          if (discard.current || !sendOnStop.current) return;
          const type = rec.mimeType || mimeType || 'audio/webm';
          const ext = type.includes('mp4') ? 'm4a' : 'webm';
          const blob = new Blob(chunks.current, { type });
          sendOnStop.current(
            new File([blob], `voice-note.${ext}`, { type }),
            Date.now() - startedAt.current,
          );
        };
        rec.start(250);
        startedAt.current = Date.now();

        audioContext = new AudioContext();
        const analyser = audioContext.createAnalyser();
        analyser.fftSize = 64;
        audioContext.createMediaStreamSource(media).connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        timer = setInterval(() => {
          const ms = Date.now() - startedAt.current;
          setElapsed(ms);
          analyser.getByteFrequencyData(data);
          const level = data.reduce((sum, v) => sum + v, 0) / data.length / 160;
          setLevels((prev) => [...prev.slice(1), Math.min(1, Math.max(0.08, level))]);
          if (ms >= VOICE_NOTE_MAX_MS && rec.state === 'recording') rec.stop();
        }, 100);
      } catch {
        if (cancelled) return;
        callbacks.current.onError('Zevora needs microphone access to record voice messages');
        callbacks.current.onCancel();
      }
    })();

    return () => {
      cancelled = true;
      clearInterval(timer);
      discard.current = true;
      if (recorder.current?.state === 'recording') recorder.current.stop();
      stream.current?.getTracks().forEach((t) => t.stop());
      void audioContext?.close();
    };
  }, []);

  const send = () => {
    const rec = recorder.current;
    if (!rec || rec.state !== 'recording') return;
    sendOnStop.current = onSend;
    discard.current = false;
    rec.stop();
  };

  return (
    <div className="flex items-center gap-2" role="status" aria-label="Recording voice message">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className="rounded-full text-destructive"
        aria-label="Cancel recording"
        onClick={onCancel}
      >
        <Trash2 />
      </Button>
      <span className="size-2.5 shrink-0 animate-pulse rounded-full bg-destructive" />
      <span className="w-10 text-sm tabular-nums">{formatDuration(elapsed)}</span>
      <div className="flex h-8 flex-1 items-center gap-[3px] overflow-hidden" aria-hidden>
        {levels.map((level, i) => (
          <span
            key={i}
            className="w-1 shrink-0 rounded-full bg-primary/70"
            style={{ height: `${Math.round(level * 100)}%` }}
          />
        ))}
      </div>
      <Button
        type="button"
        size="icon"
        variant="brand"
        className="rounded-full"
        aria-label="Send voice message"
        onClick={send}
      >
        <SendHorizontal />
      </Button>
    </div>
  );
}
