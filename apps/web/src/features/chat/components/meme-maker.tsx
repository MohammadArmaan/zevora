'use client';

import { useQuery } from '@tanstack/react-query';
import type { MemeTemplate } from '@zevora/contracts';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { errorMessage } from '@/lib/api/errors';
import { funApi } from '../fun';

const MAX_EDGE = 1200;

/** Classic top/bottom captions: white capitals with a black outline, wrapped to the width. */
function drawCaption(
  ctx: CanvasRenderingContext2D,
  text: string,
  width: number,
  height: number,
  position: 'top' | 'bottom',
) {
  const size = Math.round(Math.min(width, height) / 10);
  ctx.font = `900 ${size}px Impact, "Arial Black", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(3, size / 6);
  ctx.strokeStyle = 'black';
  ctx.fillStyle = 'white';

  const lines: string[] = [];
  let line = '';
  for (const word of text.toUpperCase().split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > width * 0.94) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);

  const step = size * 1.15;
  const start = position === 'top' ? size * 0.25 : height - lines.length * step - size * 0.15;
  lines.forEach((value, i) => {
    ctx.strokeText(value, width / 2, start + i * step, width * 0.96);
    ctx.fillText(value, width / 2, start + i * step, width * 0.96);
  });
}

function Editor({
  template,
  onBack,
  onSend,
}: {
  template: MemeTemplate;
  onBack: () => void;
  onSend: (meme: Blob) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [top, setTop] = useState('');
  const [bottom, setBottom] = useState('');
  const [picture, setPicture] = useState<ImageBitmap>();

  useEffect(() => {
    let gone = false;
    funApi
      .memeImage(template.id)
      .then(createImageBitmap)
      .then((bitmap) => !gone && setPicture(bitmap))
      .catch((error: unknown) => toast.error(errorMessage(error)));
    return () => {
      gone = true;
    };
  }, [template.id]);

  useEffect(() => {
    const element = canvas.current;
    const ctx = element?.getContext('2d');
    if (!element || !ctx || !picture) return;
    const scale = Math.min(1, MAX_EDGE / Math.max(picture.width, picture.height));
    element.width = Math.round(picture.width * scale);
    element.height = Math.round(picture.height * scale);
    ctx.drawImage(picture, 0, 0, element.width, element.height);
    drawCaption(ctx, top, element.width, element.height, 'top');
    drawCaption(ctx, bottom, element.width, element.height, 'bottom');
  }, [picture, top, bottom]);

  return (
    <div className="grid gap-3">
      {picture ? null : <Loader2 className="size-5 animate-spin justify-self-center" />}
      <canvas
        ref={canvas}
        aria-label={`Preview of ${template.name}`}
        className="max-h-[45vh] max-w-full justify-self-center rounded-xl"
      />
      <Input
        aria-label="Top text"
        placeholder="Top text"
        value={top}
        maxLength={120}
        onChange={(e) => setTop(e.target.value)}
      />
      <Input
        aria-label="Bottom text"
        placeholder="Bottom text"
        value={bottom}
        maxLength={120}
        onChange={(e) => setBottom(e.target.value)}
      />
      <div className="flex justify-between">
        <Button variant="ghost" onClick={onBack}>
          <ArrowLeft /> Templates
        </Button>
        <Button
          variant="brand"
          disabled={!picture}
          onClick={() => canvas.current?.toBlob((b) => b && onSend(b), 'image/jpeg', 0.9)}
        >
          Send meme
        </Button>
      </div>
    </div>
  );
}

export function MemeMaker({
  open,
  onClose,
  onSend,
}: {
  open: boolean;
  onClose: () => void;
  onSend: (meme: Blob) => void;
}) {
  const [search, setSearch] = useState('');
  const [chosen, setChosen] = useState<MemeTemplate>();
  const memes = useQuery({
    queryKey: ['memes'],
    queryFn: funApi.memes,
    enabled: open,
    staleTime: 3600_000,
  });
  const shown = memes.data?.items.filter((m) =>
    m.name.toLowerCase().includes(search.toLowerCase()),
  );
  const close = () => {
    setChosen(undefined);
    onClose();
  };
  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{chosen ? chosen.name : 'Make a meme'}</DialogTitle>
          <DialogDescription>Popular templates from Imgflip.</DialogDescription>
        </DialogHeader>
        {chosen ? (
          <Editor
            template={chosen}
            onBack={() => setChosen(undefined)}
            onSend={(meme) => {
              onSend(meme);
              close();
            }}
          />
        ) : (
          <>
            <Input
              aria-label="Search templates"
              placeholder="Search templates"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            {memes.isPending ? <Loader2 className="size-5 animate-spin" /> : null}
            {memes.isError ? (
              <p role="alert" className="text-sm text-destructive">
                {errorMessage(memes.error)}
              </p>
            ) : null}
            <div className="scroll-slim grid max-h-[55vh] grid-cols-3 gap-2 overflow-y-auto">
              {shown?.map((meme) => (
                <button
                  key={meme.id}
                  type="button"
                  onClick={() => setChosen(meme)}
                  aria-label={meme.name}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={meme.previewUrl}
                    alt=""
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    className="aspect-square w-full rounded-lg object-cover"
                  />
                </button>
              ))}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
