'use client';

import { cn } from '@/lib/utils';

export const SCRIBBLE_COLORS = [
  '#ffffff',
  '#ef4444',
  '#f59e0b',
  '#22c55e',
  '#3b82f6',
  '#a855f7',
  '#000000',
];
/** Pen sizes as a share of the picture's width. */
export const SCRIBBLE_SIZES = [0.006, 0.012, 0.024];

export interface Stroke {
  color: string;
  size: number;
  /** Points as a share of the picture's width and height, so they survive any scaling. */
  points: Array<[number, number]>;
}

/** Draws scribbles onto a picture of the given size. Used for the preview and the saved file. */
export function paintStrokes(
  context: CanvasRenderingContext2D,
  strokes: Stroke[],
  width: number,
  height: number,
) {
  context.lineCap = 'round';
  context.lineJoin = 'round';
  for (const stroke of strokes) {
    context.strokeStyle = stroke.color;
    context.fillStyle = stroke.color;
    context.lineWidth = stroke.size * width;
    const [first, ...rest] = stroke.points;
    if (!first) continue;
    context.beginPath();
    if (rest.length === 0) {
      context.arc(first[0] * width, first[1] * height, context.lineWidth / 2, 0, 7);
      context.fill();
      continue;
    }
    context.moveTo(first[0] * width, first[1] * height);
    for (const [x, y] of rest) context.lineTo(x * width, y * height);
    context.stroke();
  }
}

/** Pen colours and sizes. */
export function ScribbleTools({
  color,
  size,
  onColor,
  onSize,
}: {
  color: string;
  size: number;
  onColor: (color: string) => void;
  onSize: (size: number) => void;
}) {
  return (
    <div className="flex items-center justify-center gap-2.5">
      {SCRIBBLE_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          aria-label={`Pen colour ${c}`}
          aria-pressed={color === c}
          onClick={() => onColor(c)}
          style={{ backgroundColor: c }}
          className={cn(
            'size-7 rounded-full border-2',
            color === c ? 'scale-110 border-white' : 'border-white/30',
          )}
        />
      ))}
      <span className="mx-1 h-5 w-px bg-white/25" />
      {SCRIBBLE_SIZES.map((s, i) => (
        <button
          key={s}
          type="button"
          aria-label={['Thin pen', 'Medium pen', 'Thick pen'][i]}
          aria-pressed={size === s}
          onClick={() => onSize(s)}
          className={cn(
            'grid size-7 place-items-center rounded-full',
            size === s ? 'bg-white/25' : '',
          )}
        >
          <span className="rounded-full bg-white" style={{ width: 4 + i * 4, height: 4 + i * 4 }} />
        </button>
      ))}
    </div>
  );
}
