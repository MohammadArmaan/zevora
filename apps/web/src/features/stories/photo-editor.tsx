'use client';

import { Maximize, RotateCw, Undo2, ZoomIn } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { paintStrokes, type Stroke } from '@/features/chat/components/scribble';

const WIDTH = 1080;
const HEIGHT = 1920;
const MAX_ZOOM = 4;

export interface PhotoEdit {
  zoom: number;
  x: number;
  y: number;
  /** Quarter turns clockwise. */
  turns: number;
}
export const NO_EDIT: PhotoEdit = { zoom: 1, x: 0, y: 0, turns: 0 };
export const isEdited = (e: PhotoEdit) => e.zoom !== 1 || e.x !== 0 || e.y !== 0 || e.turns !== 0;

/** Keeps the zoom in range and stops the picture being dragged away from the frame. */
function clamp(edit: PhotoEdit, image: HTMLImageElement): PhotoEdit {
  const zoom = Math.min(MAX_ZOOM, Math.max(1, edit.zoom));
  const sideways = edit.turns % 2 === 1;
  const width = sideways ? image.naturalHeight : image.naturalWidth;
  const height = sideways ? image.naturalWidth : image.naturalHeight;
  const scale = Math.min(WIDTH / width, HEIGHT / height) * zoom;
  const roomX = Math.max(0, (width * scale - WIDTH) / 2);
  const roomY = Math.max(0, (height * scale - HEIGHT) / 2);
  return {
    turns: edit.turns % 4,
    zoom,
    x: Math.min(roomX, Math.max(-roomX, edit.x)),
    y: Math.min(roomY, Math.max(-roomY, edit.y)),
  };
}

/** The one drawing used for both the preview and the shared file, so they always match. */
function draw(
  canvas: HTMLCanvasElement,
  image: HTMLImageElement,
  edit: PhotoEdit,
  strokes: Stroke[],
) {
  const context = canvas.getContext('2d');
  if (!context) return;
  const sideways = edit.turns % 2 === 1;
  const width = sideways ? image.naturalHeight : image.naturalWidth;
  const height = sideways ? image.naturalWidth : image.naturalHeight;
  const scale = Math.min(WIDTH / width, HEIGHT / height) * edit.zoom;
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.fillStyle = '#000';
  context.fillRect(0, 0, WIDTH, HEIGHT);
  context.translate(WIDTH / 2 + edit.x, HEIGHT / 2 + edit.y);
  context.rotate((edit.turns * Math.PI) / 2);
  context.scale(scale, scale);
  context.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);
  // Scribbles belong to the frame, not the picture: they stay put when the picture moves.
  context.setTransform(1, 0, 0, 1, 0, 0);
  paintStrokes(context, strokes, WIDTH, HEIGHT);
}

/** The zoom at which the picture covers the whole 9:16 frame, with nothing left empty. */
function fillZoom(image: HTMLImageElement, turns: number): number {
  const sideways = turns % 2 === 1;
  const width = sideways ? image.naturalHeight : image.naturalWidth;
  const height = sideways ? image.naturalWidth : image.naturalHeight;
  const fit = Math.min(WIDTH / width, HEIGHT / height);
  return Math.min(MAX_ZOOM, Math.max(WIDTH / width, HEIGHT / height) / fit);
}

const load = (url: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('That picture could not be read'));
    image.src = url;
  });

export async function renderPhoto(
  url: string,
  edit: PhotoEdit,
  strokes: Stroke[] = [],
): Promise<File> {
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  draw(canvas, await load(url), edit, strokes);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.92));
  if (!blob) throw new Error('That picture could not be edited');
  return new File([blob], 'story.jpg', { type: 'image/jpeg' });
}

/** Pinch or scroll to zoom, drag to move, button to rotate. */
export function PhotoEditor({
  url,
  edit,
  onChange,
  style,
  strokes = [],
  onStrokes,
  drawing = false,
  pen,
}: {
  url: string;
  edit: PhotoEdit;
  onChange: (edit: PhotoEdit) => void;
  style?: CSSProperties;
  strokes?: Stroke[];
  onStrokes?: (strokes: Stroke[]) => void;
  /** Scribble mode: dragging draws instead of moving the picture. */
  drawing?: boolean;
  pen?: { color: string; size: number };
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [image, setImage] = useState<HTMLImageElement>();
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  /** Gesture events can arrive faster than React re-renders. */
  const latest = useRef(edit);

  useEffect(() => {
    let current = true;
    void load(url).then(
      (loaded) => current && setImage(loaded),
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [url]);

  useEffect(() => {
    latest.current = edit;
    if (canvas.current && image) draw(canvas.current, image, edit, strokes);
  }, [image, edit, strokes]);

  const change = useCallback(
    (next: PhotoEdit) => {
      if (!image) return;
      latest.current = clamp(next, image);
      onChange(latest.current);
    },
    [image, onChange],
  );

  // React's wheel listener is passive, so the page would scroll along with the zoom.
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const e = latest.current;
      change({ ...e, zoom: e.zoom * Math.exp(-event.deltaY / 500) });
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [change]);

  const live = useRef<Stroke | null>(null);
  const at = (event: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const rect = event.currentTarget.getBoundingClientRect();
    return [(event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height];
  };

  const move = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (drawing) {
      const stroke = live.current;
      if (!stroke) return;
      stroke.points = [...stroke.points, at(event)];
      onStrokes?.([...strokes.slice(0, -1), { ...stroke }]);
      return;
    }
    const before = pointers.current.get(event.pointerId);
    if (!before) return;
    const point = { x: event.clientX, y: event.clientY };
    const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1];
    pointers.current.set(event.pointerId, point);
    const e = latest.current;
    const unit = WIDTH / event.currentTarget.getBoundingClientRect().width;
    if (other) {
      const was = Math.hypot(before.x - other.x, before.y - other.y);
      const is = Math.hypot(point.x - other.x, point.y - other.y);
      if (was > 0) change({ ...e, zoom: e.zoom * (is / was) });
    } else {
      change({
        ...e,
        x: e.x + (point.x - before.x) * unit,
        y: e.y + (point.y - before.y) * unit,
      });
    }
  };
  const release = (event: React.PointerEvent) => {
    live.current = null;
    pointers.current.delete(event.pointerId);
  };

  return (
    <>
      <canvas
        ref={canvas}
        width={WIDTH}
        height={HEIGHT}
        role="img"
        aria-label={
          drawing
            ? 'Your story preview. Draw on it with your finger or mouse.'
            : 'Your story preview. Pinch or scroll to zoom, drag to move.'
        }
        className={
          drawing
            ? 'size-full cursor-crosshair touch-none'
            : 'size-full cursor-grab touch-none active:cursor-grabbing'
        }
        style={style}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          if (drawing && pen && onStrokes) {
            const first: Stroke = { color: pen.color, size: pen.size, points: [at(event)] };
            live.current = first;
            onStrokes([...strokes, first]);
            return;
          }
          pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
        }}
        onPointerMove={move}
        onPointerUp={release}
        onPointerCancel={release}
      />
      {drawing ? null : (
        <div className="absolute inset-x-2 bottom-2 flex items-center gap-2 rounded-full bg-black/60 px-3 py-1.5">
          <ZoomIn className="size-4 shrink-0" />
          <input
            type="range"
            aria-label="Zoom"
            min={1}
            max={MAX_ZOOM}
            step={0.01}
            value={edit.zoom}
            onChange={(e) => change({ ...latest.current, zoom: Number(e.target.value) })}
            className="min-w-0 flex-1 accent-white"
          />
          <button
            type="button"
            aria-label="Fill the screen"
            title="Fill the screen"
            disabled={!image}
            className="disabled:opacity-40"
            onClick={() =>
              image &&
              change({
                ...NO_EDIT,
                turns: latest.current.turns,
                zoom: fillZoom(image, latest.current.turns),
              })
            }
          >
            <Maximize className="size-4" />
          </button>
          <button
            type="button"
            aria-label="Rotate"
            onClick={() => change({ ...NO_EDIT, turns: latest.current.turns + 1 })}
          >
            <RotateCw className="size-4" />
          </button>
          <button
            type="button"
            aria-label="Reset"
            disabled={!isEdited(edit)}
            className="disabled:opacity-40"
            onClick={() => change(NO_EDIT)}
          >
            <Undo2 className="size-4" />
          </button>
        </div>
      )}
    </>
  );
}
