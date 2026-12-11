'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  STORY_AUDIO_MAX_BYTES,
  STORY_BACKGROUNDS,
  STORY_CAPTION_MAX,
  STORY_FILTERS,
  STORY_MEDIA_MAX_BYTES,
  STORY_TRACKS,
  STORY_VIDEO_MAX_MS,
  type StoryBackground,
  type StoryFilter,
} from '@zevora/contracts';
import { Image as ImageIcon, Laugh, Loader2, Music, Square, Type, X } from 'lucide-react';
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
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Textarea } from '@/components/ui/textarea';
import { Gifs } from '@/features/chat/components/fun-picker';
import { MemeMaker } from '@/features/chat/components/meme-maker';
import { funApi } from '@/features/chat/fun';
import { errorMessage } from '@/lib/api/errors';
import { cn } from '@/lib/utils';
import { storiesApi, storiesKey, trackUrl } from './api';
import { isEdited, NO_EDIT, PhotoEditor, renderPhoto, type PhotoEdit } from './photo-editor';

const chip = (on: boolean) =>
  cn(
    'rounded-full border px-3 py-1 text-xs font-semibold capitalize transition-colors',
    on ? 'border-primary bg-primary text-primary-foreground' : 'hover:bg-accent',
  );

interface Picked {
  file: File;
  url: string;
  video: boolean;
  durationMs?: number | undefined;
}

const durationOf = (url: string) =>
  new Promise<number>((resolve) => {
    const probe = document.createElement('video');
    probe.preload = 'metadata';
    probe.onloadedmetadata = () => resolve(probe.duration * 1000);
    probe.onerror = () => resolve(0);
    probe.src = url;
  });

export function StoryComposer({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const [textOnly, setTextOnly] = useState(false);
  const [picked, setPicked] = useState<Picked>();
  const [edit, setEdit] = useState<PhotoEdit>(NO_EDIT);
  const [caption, setCaption] = useState('');
  const [filter, setFilter] = useState<StoryFilter>('none');
  const [background, setBackground] = useState<StoryBackground>('blue');
  const [track, setTrack] = useState<string>();
  const [song, setSong] = useState<File>();
  const [playing, setPlaying] = useState(false);
  const [memes, setMemes] = useState(false);
  const [gifs, setGifs] = useState(false);
  const media = useRef<HTMLInputElement>(null);
  const songInput = useRef<HTMLInputElement>(null);
  const player = useRef<HTMLAudioElement>(null);

  // Object URLs are freed when replaced or when the composer closes.
  useEffect(() => () => void (picked && URL.revokeObjectURL(picked.url)), [picked]);

  const choose = async (file: File | undefined) => {
    if (!file) return;
    const video = file.type.startsWith('video/');
    if (!video && !file.type.startsWith('image/'))
      return void toast.error('Choose a photo or video');
    if (file.size > STORY_MEDIA_MAX_BYTES) return void toast.error('That file is over 25 MB');
    const url = URL.createObjectURL(file);
    const durationMs = video ? await durationOf(url) : undefined;
    if (durationMs && durationMs > STORY_VIDEO_MAX_MS + 500) {
      URL.revokeObjectURL(url);
      return void toast.error('Videos can be up to 60 seconds');
    }
    setTextOnly(false);
    setEdit(NO_EDIT);
    setPicked({ file, url, video, durationMs });
  };

  const listen = (id: string | undefined) => {
    const audio = player.current;
    if (!audio) return;
    if (!id) {
      audio.pause();
      return setPlaying(false);
    }
    audio.src = trackUrl(id);
    void audio.play().then(
      () => setPlaying(true),
      () => setPlaying(false),
    );
  };

  const share = useMutation({
    mutationFn: async () => {
      const form = new FormData();
      form.append('caption', caption);
      form.append('background', background);
      if (!textOnly && picked) {
        form.append('filter', filter);
        // An untouched picture is sent as it is.
        const file = isEdited(edit) ? await renderPhoto(picked.url, edit) : picked.file;
        form.append('media', file, file.name);
        if (picked.durationMs) form.append('durationMs', String(Math.round(picked.durationMs)));
      }
      if (song) form.append('audio', song, song.name);
      else if (track) form.append('trackId', track);
      return storiesApi.create(form);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: storiesKey });
      toast.success('Story shared for 24 hours');
      onClose();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const ready = textOnly ? !!caption.trim() : !!picked;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92dvh] gap-3 overflow-y-auto p-4 sm:max-w-md sm:p-6">
        <DialogHeader>
          <DialogTitle>New story</DialogTitle>
          <DialogDescription>
            Gone after 24 hours. Seen by people you have messaged.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-2">
          <button type="button" className={chip(!textOnly)} onClick={() => setTextOnly(false)}>
            <ImageIcon className="mr-1 inline size-3.5" /> Photo or video
          </button>
          <button type="button" className={chip(textOnly)} onClick={() => setTextOnly(true)}>
            <Type className="mr-1 inline size-3.5" /> Text
          </button>
        </div>

        <div
          className="relative mx-auto grid aspect-[9/16] h-[40dvh] max-h-96 place-items-center overflow-hidden rounded-2xl bg-neutral-900 text-white"
          style={textOnly ? { background: STORY_BACKGROUNDS[background] } : undefined}
        >
          {textOnly ? (
            <p className="px-4 text-center font-display text-xl font-bold break-words">
              {caption || 'Type something'}
            </p>
          ) : picked ? (
            picked.video ? (
              <video
                src={picked.url}
                muted
                autoPlay
                loop
                playsInline
                className="size-full object-contain"
                style={{ filter: STORY_FILTERS[filter] }}
              />
            ) : picked.file.type === 'image/gif' ? (
              // Editing would freeze the animation.
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={picked.url}
                alt="Your story preview"
                className="size-full object-contain"
                style={{ filter: STORY_FILTERS[filter] }}
              />
            ) : (
              <PhotoEditor
                url={picked.url}
                edit={edit}
                onChange={setEdit}
                style={{ filter: STORY_FILTERS[filter] }}
              />
            )
          ) : (
            <Button type="button" variant="glass" onClick={() => media.current?.click()}>
              <ImageIcon /> Choose
            </Button>
          )}
          {!textOnly && picked ? (
            <button
              type="button"
              aria-label="Remove picture"
              onClick={() => setPicked(undefined)}
              className="absolute top-2 right-2 rounded-full bg-black/60 p-1.5"
            >
              <X className="size-4" />
            </button>
          ) : null}
        </div>

        <input
          ref={media}
          type="file"
          hidden
          accept="image/*,video/*"
          aria-label="Choose a photo or video"
          onChange={(e) => {
            void choose(e.target.files?.[0]);
            e.target.value = '';
          }}
        />

        {textOnly ? (
          <div className="flex justify-center gap-2">
            {(Object.keys(STORY_BACKGROUNDS) as StoryBackground[]).map((name) => (
              <button
                key={name}
                type="button"
                aria-label={`${name} background`}
                aria-pressed={background === name}
                onClick={() => setBackground(name)}
                className={cn(
                  'size-8 rounded-full ring-offset-2 ring-offset-background',
                  background === name && 'ring-2 ring-primary',
                )}
                style={{ background: STORY_BACKGROUNDS[name] }}
              />
            ))}
          </div>
        ) : (
          <>
            <div className="flex flex-wrap justify-center gap-2">
              <button type="button" className={chip(false)} onClick={() => media.current?.click()}>
                Photo / video
              </button>
              <Popover open={gifs} onOpenChange={setGifs}>
                <PopoverTrigger className={chip(false)}>GIF</PopoverTrigger>
                <PopoverContent className="w-80 p-2">
                  <Gifs
                    onSend={(id) => {
                      setGifs(false);
                      funApi
                        .gifFile(id)
                        .then((blob) =>
                          choose(new File([blob], 'story.gif', { type: 'image/gif' })),
                        )
                        .catch((error: unknown) => toast.error(errorMessage(error)));
                    }}
                  />
                </PopoverContent>
              </Popover>
              <button type="button" className={chip(false)} onClick={() => setMemes(true)}>
                <Laugh className="mr-1 inline size-3.5" /> Meme
              </button>
            </div>
            {picked ? (
              <div className="flex gap-2 overflow-x-auto pb-1" role="group" aria-label="Filter">
                {(Object.keys(STORY_FILTERS) as StoryFilter[]).map((name) => (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={filter === name}
                    className={cn(chip(filter === name), 'shrink-0')}
                    onClick={() => setFilter(name)}
                  >
                    {name === 'none' ? 'Original' : name}
                  </button>
                ))}
              </div>
            ) : null}
          </>
        )}

        <Textarea
          aria-label={textOnly ? 'Your words' : 'Caption'}
          placeholder={textOnly ? 'What’s on your mind?' : 'Add a caption'}
          value={caption}
          maxLength={STORY_CAPTION_MAX}
          rows={2}
          onChange={(e) => setCaption(e.target.value)}
        />

        <div className="grid gap-2">
          <p className="flex items-center gap-1.5 text-sm font-semibold">
            <Music className="size-4" /> Music
            {playing ? (
              <button
                type="button"
                onClick={() => listen(undefined)}
                className="ml-auto flex items-center gap-1 text-xs text-muted-foreground"
              >
                <Square className="size-3" /> Stop preview
              </button>
            ) : null}
          </p>
          <div className="flex flex-wrap gap-2">
            {STORY_TRACKS.map((t) => (
              <button
                key={t.id}
                type="button"
                aria-pressed={track === t.id && !song}
                className={chip(track === t.id && !song)}
                onClick={() => {
                  const next = track === t.id && !song ? undefined : t.id;
                  setSong(undefined);
                  setTrack(next);
                  listen(next);
                }}
              >
                {t.title} · {t.mood}
              </button>
            ))}
            <button
              type="button"
              className={chip(!!song)}
              onClick={() => {
                if (song) return setSong(undefined);
                songInput.current?.click();
              }}
            >
              {song ? `${song.name.slice(0, 22)} ✕` : 'My own song…'}
            </button>
          </div>
          <input
            ref={songInput}
            type="file"
            hidden
            accept="audio/*"
            aria-label="Choose a song"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              if (file.size > STORY_AUDIO_MAX_BYTES) return void toast.error('Songs can be 10 MB');
              listen(undefined);
              setTrack(undefined);
              setSong(file);
            }}
          />
          <audio ref={player} loop />
          {song ? (
            <p className="text-xs text-muted-foreground">Only share music you have the right to.</p>
          ) : null}
        </div>

        <Button
          variant="brand"
          size="lg"
          disabled={!ready || share.isPending}
          onClick={() => share.mutate()}
        >
          {share.isPending ? <Loader2 className="animate-spin" /> : null}
          Share story
        </Button>

        <MemeMaker
          open={memes}
          onClose={() => setMemes(false)}
          onSend={(meme) => void choose(new File([meme], 'meme.jpg', { type: 'image/jpeg' }))}
        />
      </DialogContent>
    </Dialog>
  );
}
