'use client';

import type { AttachmentDto, LinkPreviewDto, Location } from '@zevora/contracts';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  MapPin,
  Mic,
  Pause,
  Play,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { errorMessage } from '@/lib/api/errors';
import {
  downloadAttachment,
  formatBytes,
  formatDuration,
  mapLink,
  refreshAttachmentUrl,
} from '../media';

export function saveAttachment(attachment: { id: string; fileName: string | null }) {
  downloadAttachment(attachment).catch((e: unknown) => toast.error(errorMessage(e)));
}

/**
 * Signed links expire (12h). On a load error we ask the server for fresh ones once and retry,
 * so an old conversation opened days later still shows its pictures.
 */
function useFreshAttachment(attachment: AttachmentDto) {
  const [fresh, setFresh] = useState<AttachmentDto | null>(null);
  const retried = useRef(false);
  const current = fresh && fresh.id === attachment.id ? fresh : attachment;
  const onError = () => {
    if (retried.current) return;
    retried.current = true;
    refreshAttachmentUrl(attachment.id)
      .then(setFresh)
      .catch(() => undefined);
  };
  return { attachment: current, onError };
}

export function StickerImage({ attachment }: { attachment: AttachmentDto }) {
  const { attachment: a, onError } = useFreshAttachment(attachment);
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={a.url} alt="Sticker" onError={onError} className="size-40 object-contain" />;
}

function Visual({
  attachment,
  onOpen,
  className,
  style,
  overlay,
}: {
  attachment: AttachmentDto;
  onOpen: () => void;
  className?: string;
  style?: React.CSSProperties;
  overlay?: React.ReactNode;
}) {
  const { attachment: a, onError } = useFreshAttachment(attachment);
  const isVideo = a.kind === 'VIDEO';
  return (
    <button
      type="button"
      onClick={onOpen}
      style={style}
      aria-label={isVideo ? 'Play video' : 'Open photo'}
      className={cn('relative block overflow-hidden bg-black/10', className)}
    >
      {isVideo ? (
        <video
          src={`${a.url}#t=0.1`}
          preload="metadata"
          muted
          playsInline
          onError={onError}
          className="size-full object-cover"
        />
      ) : (
        // Signed storage URLs change per request, so next/image's optimiser can't cache them.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={a.thumbUrl ?? a.url}
          alt={a.fileName ?? 'Photo'}
          loading="lazy"
          onError={onError}
          className="size-full object-cover"
        />
      )}
      {isVideo ? (
        <span className="absolute inset-0 grid place-items-center bg-black/20">
          <span className="grid size-11 place-items-center rounded-full bg-black/55 text-white backdrop-blur">
            <Play className="size-5 translate-x-px fill-current" />
          </span>
          {a.durationMs ? (
            <span className="absolute bottom-1.5 left-2 rounded bg-black/55 px-1.5 text-[10px] font-medium text-white">
              {formatDuration(a.durationMs)}
            </span>
          ) : null}
        </span>
      ) : null}
      {overlay}
    </button>
  );
}

/** Photos and videos of one message: 1 large, 2 side by side, 3–4 in a grid, more with "+N". */
export function MediaGrid({ items }: { items: AttachmentDto[] }) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  if (items.length === 0) return null;
  const shown = items.slice(0, 4);
  const extra = items.length - shown.length;

  const single = items.length === 1;

  return (
    <>
      <div
        className={cn(
          'overflow-hidden rounded-xl',
          single ? 'w-80 max-w-full' : 'grid w-80 max-w-full grid-cols-2 gap-0.5',
        )}
      >
        {shown.map((item, i) => (
          <div key={item.id} className="group/media relative">
            <Visual
              attachment={item}
              onOpen={() => setOpenIndex(i)}
              className={single ? 'max-h-80 w-full' : 'aspect-square'}
              // Reserve the picture's shape up front so the chat doesn't jump when it loads.
              style={
                single
                  ? {
                      aspectRatio:
                        item.width && item.height
                          ? Math.min(Math.max(item.width / item.height, 0.6), 1.8)
                          : 4 / 3,
                    }
                  : undefined
              }
              overlay={
                extra > 0 && i === shown.length - 1 ? (
                  <span className="absolute inset-0 grid place-items-center bg-black/55 text-2xl font-semibold text-white">
                    +{extra + 1}
                  </span>
                ) : null
              }
            />
            <button
              type="button"
              aria-label="Download"
              onClick={() => saveAttachment(item)}
              className="absolute top-1.5 right-1.5 grid size-7 place-items-center rounded-full bg-black/55 text-white opacity-0 transition-opacity group-focus-within/media:opacity-100 group-hover/media:opacity-100"
            >
              <Download className="size-3.5" />
            </button>
          </div>
        ))}
      </div>
      <Lightbox items={items} index={openIndex} onIndex={setOpenIndex} />
    </>
  );
}

function Lightbox({
  items,
  index,
  onIndex,
}: {
  items: AttachmentDto[];
  index: number | null;
  onIndex: (i: number | null) => void;
}) {
  if (index === null || !items[index]) return null;
  return <LightboxView items={items} index={index} onIndex={onIndex} />;
}

function LightboxView({
  items,
  index,
  onIndex,
}: {
  items: AttachmentDto[];
  index: number;
  onIndex: (i: number | null) => void;
}) {
  const { attachment, onError } = useFreshAttachment(items[index]!);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') onIndex(Math.min(items.length - 1, index + 1));
      if (e.key === 'ArrowLeft') onIndex(Math.max(0, index - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [index, items.length, onIndex]);

  return (
    <Dialog open onOpenChange={(next) => !next && onIndex(null)}>
      <DialogContent className="max-w-[96vw] border-0 bg-black/90 p-2 text-white sm:max-w-5xl sm:p-4">
        <DialogTitle className="sr-only">Media viewer</DialogTitle>
        <DialogDescription className="sr-only">
          {index + 1} of {items.length}
        </DialogDescription>
        <div className="relative grid max-h-[80vh] place-items-center">
          {attachment.kind === 'VIDEO' ? (
            <video
              key={attachment.id}
              src={attachment.url}
              controls
              autoPlay
              playsInline
              onError={onError}
              className="max-h-[80vh] max-w-full rounded-lg"
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={attachment.id}
              src={attachment.url}
              alt={attachment.fileName ?? 'Photo'}
              onError={onError}
              className="max-h-[80vh] max-w-full rounded-lg object-contain"
            />
          )}
          {index > 0 ? (
            <button
              type="button"
              aria-label="Previous"
              onClick={() => onIndex(index - 1)}
              className="absolute left-1 rounded-full bg-black/50 p-2 hover:bg-black/70"
            >
              <ChevronLeft className="size-5" />
            </button>
          ) : null}
          {index < items.length - 1 ? (
            <button
              type="button"
              aria-label="Next"
              onClick={() => onIndex(index + 1)}
              className="absolute right-1 rounded-full bg-black/50 p-2 hover:bg-black/70"
            >
              <ChevronRight className="size-5" />
            </button>
          ) : null}
        </div>
        <div className="flex items-center justify-between pr-8 pl-1 text-sm text-white/80">
          <span>
            {index + 1} / {items.length}
          </span>
          <button
            type="button"
            aria-label="Download"
            onClick={() => saveAttachment(attachment)}
            className="rounded-full p-2 hover:bg-white/10"
          >
            <Download className="size-5" />
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function DocumentCard({ attachment, mine }: { attachment: AttachmentDto; mine: boolean }) {
  const { attachment: a } = useFreshAttachment(attachment);
  const ext = (a.fileName?.split('.').pop() ?? 'file').slice(0, 4).toUpperCase();
  return (
    <a
      href={a.url}
      download={a.fileName ?? true}
      className={cn(
        'flex w-64 max-w-full items-center gap-3 rounded-xl p-2.5 no-underline',
        mine ? 'bg-white/15 hover:bg-white/20' : 'bg-primary/10 hover:bg-primary/15',
      )}
    >
      <span
        className={cn(
          'grid size-10 shrink-0 place-items-center rounded-lg',
          mine ? 'bg-white/20' : 'bg-primary/15 text-primary',
        )}
      >
        <FileText className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{a.fileName ?? 'File'}</span>
        <span className={cn('block text-xs', mine ? 'text-white/70' : 'text-muted-foreground')}>
          {ext} · {formatBytes(a.sizeBytes)}
        </span>
      </span>
      <Download className="size-4 shrink-0 opacity-70" />
    </a>
  );
}

export function AudioPlayer({
  attachment,
  mine,
  voice,
}: {
  attachment: AttachmentDto;
  mine: boolean;
  voice: boolean;
}) {
  const { attachment: a, onError } = useFreshAttachment(attachment);
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const total = a.durationMs ?? 0;

  const toggle = () => {
    const el = audio.current;
    if (!el) return;
    if (el.paused) void el.play().catch(() => undefined);
    else el.pause();
  };

  return (
    <div className="flex w-64 max-w-full items-center gap-2.5">
      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? 'Pause' : voice ? 'Play voice message' : 'Play audio'}
        className={cn(
          'grid size-10 shrink-0 place-items-center rounded-full',
          mine ? 'bg-white/20 hover:bg-white/30' : 'bg-primary text-primary-foreground',
        )}
      >
        {playing ? (
          <Pause className="size-4 fill-current" />
        ) : (
          <Play className="size-4 translate-x-px fill-current" />
        )}
      </button>
      <div className="min-w-0 flex-1">
        <input
          type="range"
          min={0}
          max={Math.max(total, position, 1)}
          value={position}
          aria-label="Seek"
          onChange={(e) => {
            const next = Number(e.target.value);
            setPosition(next);
            if (audio.current) audio.current.currentTime = next / 1000;
          }}
          className="h-1 w-full cursor-pointer accent-current"
        />
        <span
          className={cn(
            'mt-0.5 flex items-center gap-1 text-[11px]',
            mine ? 'text-white/70' : 'text-muted-foreground',
          )}
        >
          {voice ? <Mic className="size-3" /> : null}
          {formatDuration(playing || position > 0 ? position : total)}
        </span>
      </div>
      <audio
        ref={audio}
        src={a.url}
        preload="none"
        onError={onError}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setPosition(0);
        }}
        onTimeUpdate={(e) => setPosition(e.currentTarget.currentTime * 1000)}
      />
    </div>
  );
}

/**
 * A static card, deliberately without map tiles: loading a tile server would tell a third
 * party exactly where this chat's people are. "Open map" is an explicit, user-initiated hop.
 */
export function LocationCard({ location, mine }: { location: Location; mine: boolean }) {
  const lat = location.latitude.toFixed(5);
  const lon = location.longitude.toFixed(5);
  return (
    <a
      href={mapLink(location.latitude, location.longitude)}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        'block w-64 max-w-full overflow-hidden rounded-xl no-underline',
        mine ? 'bg-white/15 hover:bg-white/20' : 'bg-primary/10 hover:bg-primary/15',
      )}
    >
      <span className="relative grid h-24 place-items-center bg-[radial-gradient(circle_at_30%_30%,oklch(0.7_0.1_250/0.35),transparent_60%),repeating-linear-gradient(0deg,transparent_0_18px,oklch(0.5_0.05_250/0.12)_18px_19px),repeating-linear-gradient(90deg,transparent_0_18px,oklch(0.5_0.05_250/0.12)_18px_19px)]">
        <MapPin className="size-8 text-destructive drop-shadow" />
      </span>
      <span className="block px-3 py-2">
        <span className="block truncate text-sm font-medium">
          {location.label ?? 'Shared location'}
        </span>
        <span
          className={cn(
            'flex items-center gap-1 text-xs',
            mine ? 'text-white/70' : 'text-muted-foreground',
          )}
        >
          {lat}, {lon}
          {location.accuracy ? ` · ±${Math.round(location.accuracy)} m` : ''}
          <ExternalLink className="ml-auto size-3" aria-label="Open in OpenStreetMap" />
        </span>
      </span>
    </a>
  );
}

export function LinkCard({ preview, mine }: { preview: LinkPreviewDto; mine: boolean }) {
  if (!preview.title && !preview.description && !preview.imageUrl) return null;
  return (
    <a
      href={preview.url}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className={cn(
        'mt-1.5 block w-72 max-w-full overflow-hidden rounded-xl border-l-4 no-underline',
        mine ? 'border-white/70 bg-white/15' : 'border-primary bg-primary/10',
      )}
    >
      {preview.imageUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={preview.imageUrl}
          alt=""
          loading="lazy"
          className="max-h-40 w-full object-cover"
        />
      ) : null}
      <span className="block px-3 py-2">
        {preview.siteName ? (
          <span
            className={cn(
              'block text-[11px] uppercase',
              mine ? 'text-white/70' : 'text-muted-foreground',
            )}
          >
            {preview.siteName}
          </span>
        ) : null}
        {preview.title ? (
          <span className="line-clamp-2 block text-sm font-semibold">{preview.title}</span>
        ) : null}
        {preview.description ? (
          <span
            className={cn(
              'mt-0.5 line-clamp-2 block text-xs',
              mine ? 'text-white/80' : 'text-muted-foreground',
            )}
          >
            {preview.description}
          </span>
        ) : null}
      </span>
    </a>
  );
}
