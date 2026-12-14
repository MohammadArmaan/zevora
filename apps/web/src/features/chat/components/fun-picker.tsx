'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MEME_FEEDS } from '@zevora/contracts';
import { Loader2, Plus, Sticker, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { errorMessage } from '@/lib/api/errors';
import { cn } from '@/lib/utils';
import { funApi, sendPicture, sendSticker } from '../fun';
import { MemeMaker } from './meme-maker';

const failed = (error: unknown) => toast.error(errorMessage(error));

function Stickers({ onSend }: { onSend: (id: string) => void }) {
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  const stickers = useQuery({ queryKey: ['stickers'], queryFn: funApi.stickers });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['stickers'] });
  const add = useMutation({
    mutationFn: async (files: File[]) => {
      for (const file of files) await funApi.uploadSticker(file);
    },
    onError: failed,
    onSettled: refresh,
  });
  return (
    <div className="grid gap-2">
      <div className="flex gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={add.isPending}
          onClick={() => input.current?.click()}
        >
          {add.isPending ? <Loader2 className="animate-spin" /> : <Plus />} Add or import
        </Button>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setEditing((v) => !v)}>
          {editing ? 'Done' : 'Remove'}
        </Button>
      </div>
      <input
        ref={input}
        type="file"
        hidden
        multiple
        accept="image/*,.zip,.wastickers"
        aria-label="Choose sticker files"
        onChange={(e) => {
          add.mutate([...(e.target.files ?? [])]);
          e.target.value = '';
        }}
      />
      <div className="scroll-slim grid max-h-64 grid-cols-4 gap-1 overflow-y-auto">
        {stickers.data?.items.map((s) => (
          <button
            key={s.id}
            type="button"
            aria-label={editing ? 'Remove sticker' : 'Send sticker'}
            className="relative rounded-lg p-1 hover:bg-accent"
            onClick={() => {
              if (editing) void funApi.removeSticker(s.id).then(refresh).catch(failed);
              else onSend(s.id);
            }}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={s.url}
              alt={s.pack || 'Sticker'}
              className="aspect-square w-full object-contain"
            />
            {editing ? <Trash2 className="absolute top-1 right-1 size-4 text-destructive" /> : null}
          </button>
        ))}
      </div>
      {stickers.data?.items.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No stickers yet. Add any picture, or import .webp files or a sticker pack (.zip /
          .wastickers) saved from WhatsApp.
        </p>
      ) : null}
    </div>
  );
}

export function Gifs({
  onSend,
  kind = 'gif',
}: {
  onSend: (id: string) => void;
  kind?: 'gif' | 'sticker';
}) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const gifs = useQuery({
    queryKey: ['gifs', kind, query],
    queryFn: () => funApi.gifs(query, kind),
  });
  if (gifs.data && !gifs.data.available) {
    return (
      <p className="text-xs text-muted-foreground">
        GIF search is not set up on this server. You can still add your own GIFs as stickers.
      </p>
    );
  }
  return (
    <div className="grid gap-2">
      <Input
        aria-label={kind === 'sticker' ? 'Search stickers' : 'Search GIFs'}
        placeholder={
          kind === 'sticker' ? 'Search stickers, then press Enter' : 'Search GIFs, then press Enter'
        }
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            setQuery(search.trim());
          }
        }}
      />
      {gifs.isPending ? <Loader2 className="size-5 animate-spin" /> : null}
      {gifs.isError ? <p className="text-xs text-destructive">{errorMessage(gifs.error)}</p> : null}
      <div className="scroll-slim grid max-h-64 grid-cols-2 gap-1 overflow-y-auto">
        {gifs.data?.items.map((gif) => (
          <button
            key={gif.id}
            type="button"
            onClick={() => onSend(gif.id)}
            aria-label={gif.title || 'GIF'}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={gif.previewUrl}
              alt=""
              referrerPolicy="no-referrer"
              className={cn('w-full rounded-lg', kind === 'sticker' && 'bg-muted/40')}
            />
          </button>
        ))}
      </div>
      <p className="text-right text-[10px] text-muted-foreground">GIFs from GIPHY and Reddit</p>
    </div>
  );
}

const FEED_LABELS: Record<(typeof MEME_FEEDS)[number], string> = {
  memes: 'Trending',
  dankmemes: 'Dank',
  wholesomememes: 'Wholesome',
  ProgrammerHumor: 'Coding',
  IndianDankMemes: 'Indian',
  me_irl: 'Relatable',
};

/** Fresh ready-made memes from the internet, one tap to send. */
function MemeFeed({ onSend }: { onSend: (id: string) => void }) {
  const [sub, setSub] = useState<(typeof MEME_FEEDS)[number]>('memes');
  const feed = useQuery({
    queryKey: ['meme-feed', sub],
    queryFn: () => funApi.memeFeed(sub),
    staleTime: 5 * 60_000,
  });
  return (
    <div className="grid gap-2">
      <div className="scroll-slim flex gap-1 overflow-x-auto pb-1">
        {MEME_FEEDS.map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={sub === name}
            onClick={() => setSub(name)}
            className={cn(
              'shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-medium',
              sub === name
                ? 'border-primary bg-primary text-primary-foreground'
                : 'hover:bg-accent',
            )}
          >
            {FEED_LABELS[name]}
          </button>
        ))}
      </div>
      {feed.isPending ? <Loader2 className="size-5 animate-spin" /> : null}
      {feed.isError ? (
        <p className="text-xs text-destructive">
          Could not load memes right now. {errorMessage(feed.error)}
        </p>
      ) : null}
      <div className="scroll-slim grid max-h-64 grid-cols-2 gap-1 overflow-y-auto">
        {feed.data?.items.map((meme) => (
          <button
            key={meme.id}
            type="button"
            onClick={() => onSend(meme.id)}
            aria-label={meme.title || 'Meme'}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={meme.previewUrl}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              className="w-full rounded-lg"
            />
          </button>
        ))}
      </div>
      <p className="text-[10px] text-muted-foreground">
        Memes are shared by people on Reddit and are not checked by Zevora.
      </p>
    </div>
  );
}

/** Stickers, GIFs and memes, all sent straight into the chat. */
export function FunPicker({
  conversationId,
  replyToMessageId,
  onSent,
}: {
  conversationId: string;
  replyToMessageId: string | undefined;
  onSent: () => void;
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [memes, setMemes] = useState(false);
  const [tab, setTab] = useState<'stickers' | 'gifs' | 'memes'>('stickers');
  const [gifKind, setGifKind] = useState<'gif' | 'sticker'>('gif');

  const done = () => {
    setOpen(false);
    onSent();
  };
  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="rounded-full text-muted-foreground"
            aria-label="Stickers, GIFs and memes"
          >
            <Sticker />
          </Button>
        </PopoverTrigger>
        <PopoverContent side="top" align="start" className="grid w-80 gap-2 p-2">
          <div className="flex gap-1">
            {(['stickers', 'gifs', 'memes'] as const).map((name) => (
              <button
                key={name}
                type="button"
                aria-pressed={tab === name}
                onClick={() => setTab(name)}
                className={cn(
                  'shrink-0 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap',
                  tab === name ? 'bg-primary text-primary-foreground' : 'hover:bg-accent',
                )}
              >
                {name === 'gifs' ? 'GIFs' : name === 'memes' ? 'Memes' : 'Stickers'}
              </button>
            ))}
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                setMemes(true);
              }}
              className="shrink-0 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap hover:bg-accent"
            >
              Make one
            </button>
          </div>
          {tab === 'stickers' ? (
            <Stickers
              onSend={(id) => {
                done();
                sendSticker(queryClient, conversationId, id, replyToMessageId).catch(failed);
              }}
            />
          ) : tab === 'memes' ? (
            <MemeFeed
              onSend={(id) => {
                done();
                funApi
                  .memeFeedFile(id)
                  .then((data) =>
                    sendPicture(queryClient, conversationId, data, `meme-${id}`, replyToMessageId),
                  )
                  .catch(failed);
              }}
            />
          ) : (
            <>
              <div className="flex gap-1" role="group" aria-label="GIPHY">
                {(['gif', 'sticker'] as const).map((name) => (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={gifKind === name}
                    onClick={() => setGifKind(name)}
                    className={cn(
                      'rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap',
                      gifKind === name
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'hover:bg-accent',
                    )}
                  >
                    {name === 'gif' ? 'GIFs' : 'Animated stickers'}
                  </button>
                ))}
              </div>
              <Gifs
                kind={gifKind}
                onSend={(id) => {
                  done();
                  if (gifKind === 'sticker') {
                    // A real sticker: kept in your library, then sent.
                    funApi
                      .gifFile(id)
                      .then((data) =>
                        funApi.uploadSticker(new File([data], 'sticker.gif', { type: data.type })),
                      )
                      .then(async ({ items }) => {
                        const kept = items[0];
                        if (!kept) throw new Error('That sticker could not be saved');
                        await queryClient.invalidateQueries({ queryKey: ['stickers'] });
                        await sendSticker(queryClient, conversationId, kept.id, replyToMessageId);
                      })
                      .catch(failed);
                    return;
                  }
                  funApi
                    .gifFile(id)
                    .then((data) =>
                      sendPicture(
                        queryClient,
                        conversationId,
                        data,
                        'reaction.gif',
                        replyToMessageId,
                      ),
                    )
                    .catch(failed);
                }}
              />
            </>
          )}
        </PopoverContent>
      </Popover>
      <MemeMaker
        open={memes}
        onClose={() => setMemes(false)}
        onSend={(meme) => {
          onSent();
          void sendPicture(queryClient, conversationId, meme, 'meme.jpg', replyToMessageId);
        }}
      />
    </>
  );
}
