'use client';

import { Check, Eraser, FlipHorizontal2, Pencil, RotateCcw, Undo2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { formatDuration } from '../media';

// ── Looks ──────────────────────────────────────────────────────────────────────

const FILTERS = {
  none: { label: 'Normal', css: 'none' },
  warm: { label: 'Warm', css: 'sepia(0.35) saturate(1.35)' },
  cool: { label: 'Cool', css: 'hue-rotate(15deg) saturate(1.1) brightness(1.05)' },
  vivid: { label: 'Vivid', css: 'saturate(1.7) contrast(1.1)' },
  pop: { label: 'Pop', css: 'contrast(1.2) saturate(1.5) brightness(1.05)' },
  fade: { label: 'Fade', css: 'brightness(1.12) contrast(0.85) saturate(0.8)' },
  vintage: { label: 'Vintage', css: 'sepia(0.6) contrast(1.1) brightness(0.95) saturate(1.2)' },
  mono: { label: 'Mono', css: 'grayscale(1) contrast(1.1)' },
  noir: { label: 'Noir', css: 'grayscale(1) contrast(1.4) brightness(0.9)' },
} as const;
type FilterKey = keyof typeof FILTERS;

const COLORS = ['#ffffff', '#ef4444', '#f59e0b', '#22c55e', '#3b82f6', '#a855f7', '#000000'];
/** Pen sizes as a share of the picture's width. */
const SIZES = [0.006, 0.012, 0.024];
/** Videos can be up to 50 MB; 90 s at this rate stays well under it. */
const MAX_RECORDING_MS = 90_000;
const VIDEO_BITS = 2_500_000;
/** Holding the shutter this long starts a video. */
const HOLD_MS = 400;

interface Stroke {
  color: string;
  size: number;
  /** Points as a share of the picture's width and height, so they survive any scaling. */
  points: Array<[number, number]>;
}

type Shot = { kind: 'photo'; raw: HTMLCanvasElement } | { kind: 'video'; file: File; url: string };

/** Safari can't filter canvas drawing; there the filter strip is simply not offered. */
const canFilterCanvas = () =>
  typeof CanvasRenderingContext2D !== 'undefined' && 'filter' in CanvasRenderingContext2D.prototype;

/** One drawing for the preview and the file that gets sent, so they always match. */
function paint(
  canvas: HTMLCanvasElement,
  raw: HTMLCanvasElement,
  filter: FilterKey,
  strokes: Stroke[],
) {
  canvas.width = raw.width;
  canvas.height = raw.height;
  const context = canvas.getContext('2d');
  if (!context) return;
  context.filter = FILTERS[filter].css;
  context.drawImage(raw, 0, 0);
  context.filter = 'none';
  context.lineCap = 'round';
  context.lineJoin = 'round';
  for (const stroke of strokes) {
    context.strokeStyle = stroke.color;
    context.fillStyle = stroke.color;
    context.lineWidth = stroke.size * canvas.width;
    const [first, ...rest] = stroke.points;
    if (!first) continue;
    if (rest.length === 0) {
      context.beginPath();
      context.arc(first[0] * canvas.width, first[1] * canvas.height, context.lineWidth / 2, 0, 7);
      context.fill();
      continue;
    }
    context.beginPath();
    context.moveTo(first[0] * canvas.width, first[1] * canvas.height);
    for (const [x, y] of rest) context.lineTo(x * canvas.width, y * canvas.height);
    context.stroke();
  }
}

async function openCamera(facing: 'user' | 'environment'): Promise<MediaStream> {
  const video = { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } };
  try {
    return await navigator.mediaDevices.getUserMedia({ video, audio: true });
  } catch {
    // No microphone (or it was refused): photos still work, and so do silent clips.
    return navigator.mediaDevices.getUserMedia({ video });
  }
}

function recorderType(): string | undefined {
  return [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ].find((t) => MediaRecorder.isTypeSupported(t));
}

// ── The camera ─────────────────────────────────────────────────────────────────

/**
 * A full-screen camera, like a phone's own: switch between front and back, tap for a photo,
 * hold (or use Video mode) to record, pick a filter, and scribble on a photo before sending.
 */
export function CameraDialog({
  open,
  onOpenChange,
  onCapture,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCapture: (file: File) => void;
}) {
  if (!open || typeof document === 'undefined') return null;
  return createPortal(
    <Studio
      onClose={() => onOpenChange(false)}
      onCapture={(file) => {
        onCapture(file);
        onOpenChange(false);
      }}
    />,
    document.body,
  );
}

function Studio({ onClose, onCapture }: { onClose: () => void; onCapture: (file: File) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [media, setMedia] = useState<MediaStream | null>(null);
  const [facing, setFacing] = useState<'user' | 'environment'>('user');
  const [canFlip, setCanFlip] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterKey>('none');
  const [mode, setMode] = useState<'photo' | 'video'>('photo');
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [shot, setShot] = useState<Shot | null>(null);
  const [filtering] = useState(canFilterCanvas);

  const recorder = useRef<MediaRecorder | null>(null);
  const stopPipeline = useRef<() => void>(() => undefined);
  const startedAt = useRef(0);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const heldRecording = useRef(false);

  // Open the camera, and again whenever the person switches sides.
  useEffect(() => {
    let cancelled = false;
    let opened: MediaStream | null = null;
    Promise.resolve()
      .then(() => openCamera(facing))
      .then(async (stream) => {
        if (cancelled) return stream.getTracks().forEach((t) => t.stop());
        opened = stream;
        setMedia(stream);
        const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
        if (!cancelled) setCanFlip(devices.filter((d) => d.kind === 'videoinput').length > 1);
      })
      .catch(
        () =>
          !cancelled && setError('The camera is unavailable. Allow camera access in your browser.'),
      );
    return () => {
      cancelled = true;
      opened?.getTracks().forEach((t) => t.stop());
      setMedia(null);
    };
  }, [facing]);

  // The preview element is replaced after a retake, so attach the stream whenever it appears.
  useEffect(() => {
    if (!shot && video.current && media) video.current.srcObject = media;
  }, [media, shot]);

  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => setElapsed(Date.now() - startedAt.current), 200);
    return () => clearInterval(timer);
  }, [recording]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => () => void (shot?.kind === 'video' && URL.revokeObjectURL(shot.url)), [shot]);
  useEffect(() => () => clearTimeout(holdTimer.current), []);

  // ── Taking pictures and clips ──

  const takePhoto = () => {
    const el = video.current;
    if (!el || !el.videoWidth) return;
    const raw = document.createElement('canvas');
    raw.width = el.videoWidth;
    raw.height = el.videoHeight;
    raw.getContext('2d')?.drawImage(el, 0, 0);
    setShot({ kind: 'photo', raw });
  };

  const stopRecording = () => recorder.current?.stop();

  const startRecording = () => {
    const el = video.current;
    if (!media || !el || typeof MediaRecorder === 'undefined') {
      return void toast.error('Video recording is not supported in this browser');
    }
    let source = media;
    if (filter !== 'none' && filtering && el.videoWidth) {
      // Draw each frame through the filter and record that, so the clip looks like the preview.
      const canvas = document.createElement('canvas');
      canvas.width = el.videoWidth;
      canvas.height = el.videoHeight;
      const context = canvas.getContext('2d');
      if (context) {
        let frame = 0;
        const draw = () => {
          context.filter = FILTERS[filter].css;
          context.drawImage(el, 0, 0, canvas.width, canvas.height);
          frame = requestAnimationFrame(draw);
        };
        draw();
        source = canvas.captureStream(30);
        media.getAudioTracks().forEach((track) => source.addTrack(track));
        stopPipeline.current = () => cancelAnimationFrame(frame);
      }
    }
    const mimeType = recorderType();
    const chunks: Blob[] = [];
    const rec = new MediaRecorder(source, {
      videoBitsPerSecond: VIDEO_BITS,
      ...(mimeType ? { mimeType } : {}),
    });
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = () => {
      stopPipeline.current();
      stopPipeline.current = () => undefined;
      setRecording(false);
      const type = (rec.mimeType || mimeType || 'video/webm').split(';')[0] ?? 'video/webm';
      const file = new File(
        [...chunks],
        `video-${Date.now()}.${type.includes('mp4') ? 'mp4' : 'webm'}`,
        {
          type,
        },
      );
      setShot({ kind: 'video', file, url: URL.createObjectURL(file) });
    };
    recorder.current = rec;
    rec.start(500);
    startedAt.current = Date.now();
    setElapsed(0);
    setRecording(true);
  };

  // Stop on its own at the limit.
  useEffect(() => {
    if (recording && elapsed >= MAX_RECORDING_MS) recorder.current?.stop();
  }, [recording, elapsed]);

  // ── The shutter: tap for a photo, hold to record, or tap to start/stop in Video mode ──

  const pressShutter = () => {
    heldRecording.current = false;
    if (mode !== 'photo' || recording) return;
    holdTimer.current = setTimeout(() => {
      heldRecording.current = true;
      startRecording();
    }, HOLD_MS);
  };
  const releaseShutter = () => {
    clearTimeout(holdTimer.current);
    if (heldRecording.current) {
      heldRecording.current = false;
      return stopRecording();
    }
    if (mode === 'photo') return takePhoto();
    if (recording) stopRecording();
    else startRecording();
  };

  if (error) {
    return (
      <Frame>
        <div className="grid flex-1 place-items-center p-8 text-center text-sm text-white/80">
          <div>
            <p>{error}</p>
            <button
              type="button"
              onClick={onClose}
              className="mt-4 rounded-full bg-white/15 px-4 py-2"
            >
              Close
            </button>
          </div>
        </div>
      </Frame>
    );
  }

  if (shot?.kind === 'video') {
    return (
      <Frame>
        <video
          src={shot.url}
          controls
          loop
          autoPlay
          playsInline
          aria-label="Your video"
          className="min-h-0 flex-1 bg-black object-contain"
        />
        <ReviewBar
          onRetake={() => setShot(null)}
          onSend={() => onCapture(shot.file)}
          label="Send video"
        />
      </Frame>
    );
  }

  if (shot?.kind === 'photo') {
    return (
      <PhotoReview
        raw={shot.raw}
        filter={filter}
        onFilter={setFilter}
        filtering={filtering}
        onRetake={() => setShot(null)}
        onDone={onCapture}
        onClose={onClose}
      />
    );
  }

  return (
    <Frame>
      <div className="relative min-h-0 flex-1 bg-black">
        <video
          ref={video}
          autoPlay
          muted
          playsInline
          aria-label="Camera preview"
          style={{ filter: FILTERS[filter].css }}
          className={cn('size-full object-contain', facing === 'user' && '-scale-x-100')}
        />
        <div className="absolute inset-x-0 top-0 flex items-center justify-between p-3">
          <RoundButton label="Close camera" onClick={onClose}>
            <X />
          </RoundButton>
          {recording ? (
            <span className="flex items-center gap-1.5 rounded-full bg-black/60 px-3 py-1 text-sm">
              <span className="size-2.5 animate-pulse rounded-full bg-red-500" />
              {formatDuration(elapsed)}
            </span>
          ) : null}
          {canFlip && !recording ? (
            <RoundButton
              label={facing === 'user' ? 'Switch to back camera' : 'Switch to front camera'}
              onClick={() => setFacing((f) => (f === 'user' ? 'environment' : 'user'))}
            >
              <FlipHorizontal2 />
            </RoundButton>
          ) : (
            <span className="size-10" />
          )}
        </div>
      </div>
      <div className="space-y-3 bg-black px-3 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {filtering && !recording ? <FilterStrip value={filter} onChange={setFilter} /> : null}
        {!recording ? (
          <div
            role="tablist"
            aria-label="Camera mode"
            className="flex justify-center gap-5 text-sm"
          >
            {(['photo', 'video'] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                onClick={() => setMode(m)}
                className={cn(
                  'rounded-full px-3 py-1 font-semibold uppercase tracking-wide',
                  mode === m ? 'bg-white/20 text-white' : 'text-white/55',
                )}
              >
                {m}
              </button>
            ))}
          </div>
        ) : null}
        <div className="flex justify-center">
          <button
            type="button"
            disabled={!media}
            aria-label={
              mode === 'photo'
                ? 'Take photo. Hold to record video.'
                : recording
                  ? 'Stop recording'
                  : 'Start recording'
            }
            onPointerDown={pressShutter}
            onPointerUp={releaseShutter}
            onPointerCancel={() => {
              clearTimeout(holdTimer.current);
              if (heldRecording.current) {
                heldRecording.current = false;
                stopRecording();
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                if (mode === 'photo') takePhoto();
                else if (recording) stopRecording();
                else startRecording();
              }
            }}
            className="grid size-[4.5rem] touch-none place-items-center rounded-full border-4 border-white disabled:opacity-40"
          >
            <span
              className={cn(
                'block transition-all',
                mode === 'video' || recording ? 'bg-red-500' : 'bg-white',
                recording ? 'size-6 rounded-md' : 'size-14 rounded-full',
              )}
            />
          </button>
        </div>
      </div>
    </Frame>
  );
}

// ── Pieces ─────────────────────────────────────────────────────────────────────

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Camera"
      className="fixed inset-0 z-[80] flex flex-col bg-black text-white"
    >
      {children}
    </div>
  );
}

function RoundButton({
  label,
  onClick,
  active = false,
  disabled = false,
  children,
}: {
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active || undefined}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'grid size-10 place-items-center rounded-full backdrop-blur transition-colors disabled:opacity-40 [&_svg]:size-5',
        active ? 'bg-white text-black' : 'bg-black/50 text-white hover:bg-black/70',
      )}
    >
      {children}
    </button>
  );
}

function FilterStrip({
  value,
  onChange,
}: {
  value: FilterKey;
  onChange: (filter: FilterKey) => void;
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Filter"
      className="scroll-slim flex gap-2 overflow-x-auto pb-1"
    >
      {(Object.keys(FILTERS) as FilterKey[]).map((key) => (
        <button
          key={key}
          type="button"
          role="radio"
          aria-checked={value === key}
          onClick={() => onChange(key)}
          className={cn(
            'shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold',
            value === key ? 'bg-white text-black' : 'bg-white/15 text-white',
          )}
        >
          {FILTERS[key].label}
        </button>
      ))}
    </div>
  );
}

function ReviewBar({
  onRetake,
  onSend,
  label,
  children,
}: {
  onRetake: () => void;
  onSend: () => void;
  label: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-3 bg-black px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <button
        type="button"
        onClick={onRetake}
        className="flex items-center gap-1.5 rounded-full bg-white/15 px-4 py-2.5 text-sm font-semibold"
      >
        <RotateCcw className="size-4" /> Retake
      </button>
      <div className="flex-1">{children}</div>
      <button
        type="button"
        onClick={onSend}
        className="flex items-center gap-1.5 rounded-full bg-white px-5 py-2.5 text-sm font-bold text-black"
      >
        <Check className="size-4" /> {label}
      </button>
    </div>
  );
}

/** Review a photo: change the filter, scribble on it, then use it. */
function PhotoReview({
  raw,
  filter,
  onFilter,
  filtering,
  onRetake,
  onDone,
  onClose,
}: {
  raw: HTMLCanvasElement;
  filter: FilterKey;
  onFilter: (filter: FilterKey) => void;
  filtering: boolean;
  onRetake: () => void;
  onDone: (file: File) => void;
  onClose: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [drawing, setDrawing] = useState(false);
  const [color, setColor] = useState(COLORS[1] ?? '#ef4444');
  const [size, setSize] = useState(SIZES[1] ?? 0.012);
  const live = useRef<Stroke | null>(null);

  useEffect(() => {
    if (canvas.current) paint(canvas.current, raw, filter, strokes);
  }, [raw, filter, strokes]);

  const point = (event: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const rect = event.currentTarget.getBoundingClientRect();
    return [(event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height];
  };

  const send = () => {
    const out = document.createElement('canvas');
    paint(out, raw, filter, strokes);
    out.toBlob(
      (blob) => {
        if (!blob) return void toast.error('That photo could not be saved');
        onDone(new File([blob], `photo-${Date.now()}.jpg`, { type: 'image/jpeg' }));
      },
      'image/jpeg',
      0.92,
    );
  };

  return (
    <Frame>
      <div className="relative flex min-h-0 flex-1 items-center justify-center bg-black">
        <canvas
          ref={canvas}
          role="img"
          aria-label={drawing ? 'Your photo. Draw on it with your finger or mouse.' : 'Your photo'}
          className={cn(
            'max-h-full max-w-full object-contain',
            drawing ? 'cursor-crosshair touch-none' : '',
          )}
          onPointerDown={(event) => {
            if (!drawing) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            const first: Stroke = { color, size, points: [point(event)] };
            live.current = first;
            setStrokes((all) => [...all, first]);
          }}
          onPointerMove={(event) => {
            const stroke = live.current;
            if (!stroke) return;
            stroke.points = [...stroke.points, point(event)];
            setStrokes((all) => [...all.slice(0, -1), { ...stroke }]);
          }}
          onPointerUp={() => (live.current = null)}
          onPointerCancel={() => (live.current = null)}
        />
        <div className="absolute inset-x-0 top-0 flex items-center justify-between p-3">
          <RoundButton label="Close camera" onClick={onClose}>
            <X />
          </RoundButton>
          <div className="flex gap-2">
            <RoundButton
              label="Undo last stroke"
              disabled={strokes.length === 0}
              onClick={() => setStrokes((all) => all.slice(0, -1))}
            >
              <Undo2 />
            </RoundButton>
            <RoundButton
              label="Erase all scribbles"
              disabled={strokes.length === 0}
              onClick={() => setStrokes([])}
            >
              <Eraser />
            </RoundButton>
            <RoundButton label="Scribble" active={drawing} onClick={() => setDrawing((d) => !d)}>
              <Pencil />
            </RoundButton>
          </div>
        </div>
      </div>
      <div className="space-y-3 bg-black px-3 pt-3">
        {drawing ? (
          <div className="flex items-center justify-center gap-2.5">
            {COLORS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Pen colour ${c}`}
                aria-pressed={color === c}
                onClick={() => setColor(c)}
                style={{ backgroundColor: c }}
                className={cn(
                  'size-7 rounded-full border-2',
                  color === c ? 'scale-110 border-white' : 'border-white/30',
                )}
              />
            ))}
            <span className="mx-1 h-5 w-px bg-white/25" />
            {SIZES.map((s, i) => (
              <button
                key={s}
                type="button"
                aria-label={['Thin pen', 'Medium pen', 'Thick pen'][i]}
                aria-pressed={size === s}
                onClick={() => setSize(s)}
                className={cn(
                  'grid size-7 place-items-center rounded-full',
                  size === s ? 'bg-white/25' : '',
                )}
              >
                <span
                  className="rounded-full bg-white"
                  style={{ width: 4 + i * 4, height: 4 + i * 4 }}
                />
              </button>
            ))}
          </div>
        ) : filtering ? (
          <FilterStrip value={filter} onChange={onFilter} />
        ) : null}
      </div>
      <ReviewBar onRetake={onRetake} onSend={send} label="Send photo" />
    </Frame>
  );
}
