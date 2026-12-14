'use client';

import { STORY_MAX_ZOOM } from '@zevora/contracts';
import { Maximize, Undo2, ZoomIn } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties, type Ref } from 'react';

/** How a video sits in the 9:16 frame. x and y are shares of the frame, so it looks the same at any size. */
export interface Framing {
  zoom: number;
  x: number;
  y: number;
}
export const NO_FRAMING: Framing = { zoom: 1, x: 0, y: 0 };
export const isFramed = (f: Framing) => f.zoom !== 1 || f.x !== 0 || f.y !== 0;

const FRAME_SHAPE = 9 / 16;

/**
 * A 9:16 frame as large as fits its parent. The parent must be a size container
 * (`containerType: 'size'`).
 */
export const FRAME_STYLE: CSSProperties = {
  aspectRatio: '9 / 16',
  height: 'min(100cqh, calc(100cqw * 16 / 9))',
};

/** How much of the frame the whole video covers when it is just fitted in. */
function fitted(shape: number) {
  return shape > FRAME_SHAPE ? { w: 1, h: FRAME_SHAPE / shape } : { w: shape / FRAME_SHAPE, h: 1 };
}

function clamp(f: Framing, shape: number): Framing {
  const zoom = Math.min(STORY_MAX_ZOOM, Math.max(1, f.zoom));
  const { w, h } = fitted(shape);
  const roomX = Math.max(0, (w * zoom - 1) / 2);
  const roomY = Math.max(0, (h * zoom - 1) / 2);
  return {
    zoom,
    x: Math.min(roomX, Math.max(-roomX, f.x)),
    y: Math.min(roomY, Math.max(-roomY, f.y)),
  };
}

/** The zoom at which the video covers the whole frame. */
const fillZoom = (shape: number) => {
  const { w, h } = fitted(shape);
  return Math.min(STORY_MAX_ZOOM, 1 / Math.min(w, h));
};

/**
 * A video in a 9:16 frame. Give it `onFramingChange` to let the author pinch, scroll and drag it
 * into place; without that it only shows the result.
 */
export function FramedVideo({
  src,
  framing,
  onFramingChange,
  videoRef,
  filter,
  muted = true,
  loop = false,
  onTimeUpdate,
  onEnded,
}: {
  src: string;
  framing: Framing;
  onFramingChange?: (framing: Framing) => void;
  videoRef?: Ref<HTMLVideoElement>;
  filter?: string;
  muted?: boolean;
  loop?: boolean;
  onTimeUpdate?: (video: HTMLVideoElement) => void;
  onEnded?: () => void;
}) {
  const frame = useRef<HTMLDivElement>(null);
  const [shape, setShape] = useState(FRAME_SHAPE);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const latest = useRef(framing);
  const editable = !!onFramingChange;
  const shown = clamp(framing, shape);

  useEffect(() => {
    latest.current = shown;
  });

  const change = (next: Framing) => {
    latest.current = clamp(next, shape);
    onFramingChange?.(latest.current);
  };

  // React's wheel listener is passive, so the page would scroll along with the zoom.
  useEffect(() => {
    const el = frame.current;
    if (!el || !onFramingChange) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const f = latest.current;
      latest.current = clamp({ ...f, zoom: f.zoom * Math.exp(-event.deltaY / 500) }, shape);
      onFramingChange(latest.current);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [onFramingChange, shape]);

  const move = (event: React.PointerEvent<HTMLDivElement>) => {
    const before = pointers.current.get(event.pointerId);
    if (!before) return;
    const point = { x: event.clientX, y: event.clientY };
    const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1];
    pointers.current.set(event.pointerId, point);
    const f = latest.current;
    if (other) {
      const was = Math.hypot(before.x - other.x, before.y - other.y);
      const is = Math.hypot(point.x - other.x, point.y - other.y);
      if (was > 0) change({ ...f, zoom: f.zoom * (is / was) });
    } else {
      const rect = event.currentTarget.getBoundingClientRect();
      change({
        ...f,
        x: f.x + (point.x - before.x) / rect.width,
        y: f.y + (point.y - before.y) / rect.height,
      });
    }
  };
  const release = (event: React.PointerEvent) => pointers.current.delete(event.pointerId);

  return (
    <div
      ref={frame}
      style={FRAME_STYLE}
      className={
        editable
          ? 'relative touch-none overflow-hidden bg-black'
          : 'relative overflow-hidden bg-black'
      }
      {...(editable
        ? {
            onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
            },
            onPointerMove: move,
            onPointerUp: release,
            onPointerCancel: release,
          }
        : {})}
    >
      <video
        ref={videoRef}
        src={src}
        autoPlay
        playsInline
        muted={muted}
        loop={loop}
        aria-label={editable ? 'Your video. Pinch or scroll to zoom, drag to move.' : undefined}
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          if (v.videoWidth && v.videoHeight) setShape(v.videoWidth / v.videoHeight);
        }}
        onTimeUpdate={onTimeUpdate ? (e) => onTimeUpdate(e.currentTarget) : undefined}
        onEnded={onEnded}
        className="pointer-events-none absolute inset-0 size-full object-contain"
        style={{
          ...(filter ? { filter } : {}),
          transform: `translate(${shown.x * 100}%, ${shown.y * 100}%) scale(${shown.zoom})`,
        }}
      />
      {editable ? (
        <div
          className="absolute inset-x-2 bottom-2 flex items-center gap-2 rounded-full bg-black/60 px-3 py-1.5"
          // Keep the controls from starting a drag on the picture underneath.
          onPointerDown={(e) => e.stopPropagation()}
        >
          <ZoomIn className="size-4 shrink-0" />
          <input
            type="range"
            aria-label="Zoom"
            min={1}
            max={STORY_MAX_ZOOM}
            step={0.01}
            value={shown.zoom}
            onChange={(e) => change({ ...latest.current, zoom: Number(e.target.value) })}
            className="min-w-0 flex-1 accent-white"
          />
          <button
            type="button"
            aria-label="Fill the screen"
            title="Fill the screen"
            onClick={() => change({ ...NO_FRAMING, zoom: fillZoom(shape) })}
          >
            <Maximize className="size-4" />
          </button>
          <button
            type="button"
            aria-label="Reset"
            title="Reset"
            disabled={!isFramed(shown)}
            className="disabled:opacity-40"
            onClick={() => change(NO_FRAMING)}
          >
            <Undo2 className="size-4" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
