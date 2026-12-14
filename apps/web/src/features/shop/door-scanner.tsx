'use client';

import { Loader2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

interface Detector {
  detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue: string }>>;
}
type DetectorConstructor = new (options: { formats: string[] }) => Detector;

/** Camera scanning needs the browser's built-in QR reader: Chrome and Android have it. */
export const canScan = () =>
  typeof window !== 'undefined' &&
  'BarcodeDetector' in window &&
  !!navigator.mediaDevices?.getUserMedia;

/** Reads QR codes from the camera and hands each one over, never the same one twice in a row. */
export function DoorScanner({ onCode }: { onCode: (code: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const handler = useRef(onCode);
  // Kept current after each render, so the camera loop never calls an old handler.
  useEffect(() => {
    handler.current = onCode;
  });
  const [state, setState] = useState<'starting' | 'ready' | 'denied'>('starting');

  useEffect(() => {
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    let cancelled = false;
    const recent = new Map<string, number>();

    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (cancelled || !video.current) return stream.getTracks().forEach((t) => t.stop());
        video.current.srcObject = stream;
        await video.current.play();
        setState('ready');
        const Detector = (window as unknown as { BarcodeDetector: DetectorConstructor })
          .BarcodeDetector;
        const detector = new Detector({ formats: ['qr_code'] });
        timer = setInterval(() => {
          if (!video.current) return;
          detector
            .detect(video.current)
            .then((found) => {
              const code = found[0]?.rawValue;
              if (!code || Date.now() - (recent.get(code) ?? 0) < 4_000) return;
              recent.set(code, Date.now());
              handler.current(code);
            })
            .catch(() => undefined);
        }, 300);
      } catch {
        if (!cancelled) setState('denied');
      }
    })();

    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  return state === 'denied' ? (
    <p className="text-sm text-destructive">
      The camera is blocked. Allow it for this site, or type the code instead.
    </p>
  ) : (
    <div className="relative overflow-hidden rounded-2xl bg-black">
      <video ref={video} muted playsInline className="aspect-video w-full object-cover" />
      {state === 'starting' ? (
        <Loader2 className="absolute top-1/2 left-1/2 size-6 -translate-x-1/2 -translate-y-1/2 animate-spin text-white" />
      ) : null}
    </div>
  );
}
