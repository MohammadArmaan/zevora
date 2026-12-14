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
import {
  Camera,
  Eraser,
  Image as ImageIcon,
  Laugh,
  Loader2,
  Music,
  Pencil,
  Square,
  Type,
  Undo2,
  X,
} from 'lucide-react';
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
import { CameraDialog } from '@/features/chat/components/camera-studio';
import { Gifs } from '@/features/chat/components/fun-picker';
import { MemeMaker } from '@/features/chat/components/meme-maker';
import {
  SCRIBBLE_COLORS,
  SCRIBBLE_SIZES,
  ScribbleTools,
  type Stroke,
} from '@/features/chat/components/scribble';
import { funApi } from '@/features/chat/fun';
import { errorMessage } from '@/lib/api/errors';
import { cn } from '@/lib/utils';
import { storiesApi, storiesKey, trackUrl } from './api';
import { FramedVideo, NO_FRAMING, type Framing } from './framed-video';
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

/**
 * A video's length. Clips recorded in the browser often report no length until the end is
 * reached, so those are asked to jump there.
 */
const durationOf = (url: string) =>
  new Promise<number>((resolve) => {
    const probe = document.createElement('video');
    probe.preload = 'metadata';
    probe.onerror = () => resolve(0);
    probe.onloadedmetadata = () => {
      if (Number.isFinite(probe.duration)) return resolve(probe.duration * 1000);
      probe.ontimeupdate = () => {
        probe.ontimeupdate = null;
        resolve(Number.isFinite(probe.duration) ? probe.duration * 1000 : 0);
      };
      probe.currentTime = 1e7;
    };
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
  const [songUrl, setSongUrl] = useState<string>();
  const [songStart, setSongStart] = useState(0);
  const [songLength, setSongLength] = useState(0);
  const [framing, setFraming] = useState<Framing>(NO_FRAMING);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [drawing, setDrawing] = useState(false);
  const [color, setColor] = useState(SCRIBBLE_COLORS[1] ?? '#ef4444');
  const [size, setSize] = useState(SCRIBBLE_SIZES[1] ?? 0.012);
  const [camera, setCamera] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [memes, setMemes] = useState(false);
  const [gifs, setGifs] = useState(false);
  const media = useRef<HTMLInputElement>(null);
  const songInput = useRef<HTMLInputElement>(null);
  const player = useRef<HTMLAudioElement>(null);

  // Object URLs are freed when replaced or when the composer closes.
  useEffect(() => () => void (picked && URL.revokeObjectURL(picked.url)), [picked]);
  useEffect(() => () => void (songUrl && URL.revokeObjectURL(songUrl)), [songUrl]);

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
    setFraming(NO_FRAMING);
    setStrokes([]);
    setDrawing(false);
    setPicked({ file, url, video, durationMs });
  };

  /** Plays a song so the author can hear it (and pick where it starts). */
  const listen = (src: string | undefined) => {
    const audio = player.current;
    if (!audio) return;
    setSongStart(0);
    setSongLength(0);
    if (!src) {
      audio.pause();
      return setPlaying(false);
    }
    audio.src = src;
    void audio.play().then(
      () => setPlaying(true),
      () => setPlaying(false),
    );
  };
  const seekSong = (seconds: number) => {
    setSongStart(seconds);
    const audio = player.current;
    if (!audio) return;
    audio.currentTime = seconds;
    if (audio.paused)
      void audio.play().then(
        () => setPlaying(true),
        () => undefined,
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
        const file =
          isEdited(edit) || strokes.length > 0
            ? await renderPhoto(picked.url, edit, strokes)
            : picked.file;
        form.append('media', file, file.name);
        if (picked.durationMs) form.append('durationMs', String(Math.round(picked.durationMs)));
        if (picked.video) {
          form.append('zoom', String(framing.zoom));
          form.append('panX', String(framing.x));
          form.append('panY', String(framing.y));
        }
      }
      if (song) form.append('audio', song, song.name);
      else if (track) form.append('trackId', track);
      if (song || track) form.append('audioStartMs', String(Math.round(songStart * 1000)));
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
    <>
      {/* The camera is full screen, so the composer steps aside while it is open (its choices are kept). */}
      <Dialog open={!camera} onOpenChange={(open) => !open && onClose()}>
        <DialogContent className="max-h-[94dvh] gap-3 overflow-y-auto p-4 sm:max-w-lg sm:p-6">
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
            className="relative mx-auto grid aspect-[9/16] h-[56dvh] max-h-[34rem] place-items-center overflow-hidden rounded-2xl bg-neutral-900 text-white"
            style={{
              // The frame inside is sized from this box.
              containerType: 'size',
              ...(textOnly ? { background: STORY_BACKGROUNDS[background] } : {}),
            }}
          >
            {textOnly ? (
              <p className="px-4 text-center font-display text-xl font-bold break-words">
                {caption || 'Type something'}
              </p>
            ) : picked ? (
              picked.video ? (
                <FramedVideo
                  src={picked.url}
                  loop
                  framing={framing}
                  onFramingChange={setFraming}
                  filter={STORY_FILTERS[filter]}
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
                  strokes={strokes}
                  onStrokes={setStrokes}
                  drawing={drawing}
                  pen={{ color, size }}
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
                <button type="button" className={chip(false)} onClick={() => setCamera(true)}>
                  <Camera className="mr-1 inline size-3.5" /> Camera
                </button>
                <button
                  type="button"
                  className={chip(false)}
                  onClick={() => media.current?.click()}
                >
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
              {picked && !picked.video && picked.file.type !== 'image/gif' ? (
                <div className="grid gap-2">
                  <div className="flex justify-center gap-2">
                    <button
                      type="button"
                      aria-pressed={drawing}
                      className={chip(drawing)}
                      onClick={() => setDrawing((on) => !on)}
                    >
                      <Pencil className="mr-1 inline size-3.5" /> Scribble
                    </button>
                    {strokes.length > 0 ? (
                      <>
                        <button
                          type="button"
                          className={chip(false)}
                          onClick={() => setStrokes((all) => all.slice(0, -1))}
                        >
                          <Undo2 className="mr-1 inline size-3.5" /> Undo
                        </button>
                        <button
                          type="button"
                          className={chip(false)}
                          onClick={() => setStrokes([])}
                        >
                          <Eraser className="mr-1 inline size-3.5" /> Clear
                        </button>
                      </>
                    ) : null}
                  </div>
                  {drawing ? (
                    <div className="rounded-xl bg-neutral-900 p-2">
                      <ScribbleTools
                        color={color}
                        size={size}
                        onColor={setColor}
                        onSize={setSize}
                      />
                    </div>
                  ) : null}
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
                    listen(next ? trackUrl(next) : undefined);
                  }}
                >
                  {t.title} · {t.mood}
                </button>
              ))}
              <button
                type="button"
                className={chip(!!song)}
                onClick={() => {
                  if (!song) return songInput.current?.click();
                  setSong(undefined);
                  setSongUrl(undefined);
                  listen(undefined);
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
                if (file.size > STORY_AUDIO_MAX_BYTES)
                  return void toast.error('Songs can be 10 MB');
                const url = URL.createObjectURL(file);
                setTrack(undefined);
                setSong(file);
                setSongUrl(url);
                listen(url);
              }}
            />
            <audio
              ref={player}
              onLoadedMetadata={(e) => setSongLength(e.currentTarget.duration || 0)}
              // Plays on a loop from the chosen start, not from the beginning of the song.
              onEnded={(e) => {
                e.currentTarget.currentTime = songStart;
                void e.currentTarget.play().catch(() => undefined);
              }}
            />
            {(song || track) && songLength > 0 ? (
              <label className="grid gap-1 text-xs text-muted-foreground">
                <span className="flex justify-between">
                  <span>Start the song at</span>
                  <span className="tabular-nums">
                    {Math.floor(songStart / 60)}:
                    {String(Math.floor(songStart % 60)).padStart(2, '0')} /{' '}
                    {Math.floor(songLength / 60)}:
                    {String(Math.floor(songLength % 60)).padStart(2, '0')}
                  </span>
                </span>
                <input
                  type="range"
                  aria-label="Where the song starts"
                  min={0}
                  max={Math.max(0, Math.floor(songLength) - 1)}
                  step={1}
                  value={songStart}
                  onChange={(e) => seekSong(Number(e.target.value))}
                  className="accent-primary"
                />
              </label>
            ) : null}
            {song ? (
              <p className="text-xs text-muted-foreground">
                Only share music you have the right to.
              </p>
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
      <CameraDialog
        open={camera}
        onOpenChange={setCamera}
        onCapture={(file) => void choose(file)}
        initialShape="9:16"
        maxRecordingMs={STORY_VIDEO_MAX_MS}
      />
    </>
  );
}
