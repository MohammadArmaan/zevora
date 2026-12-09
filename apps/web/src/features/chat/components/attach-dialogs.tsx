'use client';

import {
  POLL_OPTIONS_MAX,
  POLL_OPTIONS_MIN,
  type ConversationDto,
  type Location,
  type UserSummary,
} from '@zevora/contracts';
import { Camera, LocateFixed, Plus, Search, Trash2, Video } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import type { RichPayload } from '@/stores/chat-store';
import { formatDuration } from '../media';
import { UserAvatar } from './user-avatar';

// ── Camera ─────────────────────────────────────────────────────────────────────

type Shot = { file: File; url: string; kind: 'photo' | 'video' };

/** Takes a photo or records a clip with the device camera, then hands back a File. */
export function CameraDialog({
  open,
  onOpenChange,
  onCapture,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCapture: (file: File) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Camera</DialogTitle>
          <DialogDescription>Take a photo or record a short video.</DialogDescription>
        </DialogHeader>
        {open ? (
          <CameraBody
            onCapture={(file) => {
              onCapture(file);
              onOpenChange(false);
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function CameraBody({ onCapture }: { onCapture: (file: File) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const startedAt = useRef(0);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [shot, setShot] = useState<Shot | null>(null);

  useEffect(() => {
    let cancelled = false;
    // Wrapped so a browser without camera support lands in the same "can't use it" message.
    Promise.resolve()
      .then(() =>
        navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: true }),
      )
      .then((media) => {
        if (cancelled) return media.getTracks().forEach((t) => t.stop());
        stream.current = media;
        if (video.current) video.current.srcObject = media;
        setReady(true);
      })
      .catch(
        () =>
          !cancelled && setError('The camera is unavailable. Allow camera access in your browser.'),
      );
    return () => {
      cancelled = true;
      stream.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  useEffect(() => {
    if (!recording) return;
    const timer = setInterval(() => setElapsed(Date.now() - startedAt.current), 250);
    return () => clearInterval(timer);
  }, [recording]);

  useEffect(() => () => void (shot && URL.revokeObjectURL(shot.url)), [shot]);

  const takePhoto = () => {
    const el = video.current;
    if (!el || !el.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = el.videoWidth;
    canvas.height = el.videoHeight;
    const context = canvas.getContext('2d');
    // The preview is a mirror, so the saved photo is flipped to match what the person framed.
    context?.translate(canvas.width, 0);
    context?.scale(-1, 1);
    context?.drawImage(el, 0, 0);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        const file = new File([blob], `photo-${Date.now()}.jpg`, { type: 'image/jpeg' });
        setShot({ file, url: URL.createObjectURL(file), kind: 'photo' });
      },
      'image/jpeg',
      0.92,
    );
  };

  const toggleRecording = () => {
    if (recording) return recorder.current?.stop();
    if (!stream.current || typeof MediaRecorder === 'undefined') {
      return void toast.error('Video recording is not supported in this browser');
    }
    const mimeType = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ].find((t) => MediaRecorder.isTypeSupported(t));
    chunks.current = [];
    const rec = new MediaRecorder(stream.current, mimeType ? { mimeType } : undefined);
    rec.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
    rec.onstop = () => {
      setRecording(false);
      const type = (rec.mimeType || mimeType || 'video/webm').split(';')[0]!;
      const file = new File(
        chunks.current,
        `video-${Date.now()}.${type.includes('mp4') ? 'mp4' : 'webm'}`,
        {
          type,
        },
      );
      setShot({ file, url: URL.createObjectURL(file), kind: 'video' });
    };
    recorder.current = rec;
    rec.start(500);
    startedAt.current = Date.now();
    setElapsed(0);
    setRecording(true);
  };

  if (error) return <p className="py-8 text-center text-sm text-muted-foreground">{error}</p>;

  return (
    <div className="space-y-3">
      <div className="relative overflow-hidden rounded-2xl bg-black">
        {shot ? (
          shot.kind === 'photo' ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={shot.url} alt="Captured" className="aspect-video w-full object-contain" />
          ) : (
            <video src={shot.url} controls className="aspect-video w-full" />
          )
        ) : (
          <video
            ref={video}
            autoPlay
            muted
            playsInline
            aria-label="Camera preview"
            className="aspect-video w-full -scale-x-100 object-cover"
          />
        )}
        {recording ? (
          <span className="absolute top-2 left-2 flex items-center gap-1.5 rounded-full bg-black/60 px-2 py-0.5 text-xs text-white">
            <span className="size-2 animate-pulse rounded-full bg-destructive" />
            {formatDuration(elapsed)}
          </span>
        ) : null}
      </div>
      {shot ? (
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setShot(null)}>
            Retake
          </Button>
          <Button variant="brand" onClick={() => onCapture(shot.file)}>
            Use {shot.kind}
          </Button>
        </div>
      ) : (
        <div className="flex justify-center gap-3">
          <Button
            type="button"
            variant="brand"
            disabled={!ready || recording}
            onClick={takePhoto}
            className="rounded-full"
          >
            <Camera /> Photo
          </Button>
          <Button
            type="button"
            variant={recording ? 'destructive' : 'outline'}
            disabled={!ready}
            onClick={toggleRecording}
            className="rounded-full"
          >
            <Video /> {recording ? 'Stop' : 'Record'}
          </Button>
        </div>
      )}
    </div>
  );
}

// ── Location ───────────────────────────────────────────────────────────────────

interface Place {
  label: string;
  latitude: number;
  longitude: number;
}

/**
 * Share where you are, or search for somewhere else. Searching asks OpenStreetMap's public
 * geocoder, only when the user submits a query (no keystroke-by-keystroke leaks).
 */
export function LocationDialog({
  open,
  onOpenChange,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (location: Location) => void;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<Place[] | null>(null);
  const [busy, setBusy] = useState(false);

  const pick = (location: Location) => {
    onPick(location);
    onOpenChange(false);
  };

  const current = () => {
    if (!navigator.geolocation) return void toast.error('Location is not available here');
    setBusy(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setBusy(false);
        pick({
          latitude: coords.latitude,
          longitude: coords.longitude,
          ...(coords.accuracy ? { accuracy: Math.round(coords.accuracy) } : {}),
        });
      },
      () => {
        setBusy(false);
        toast.error('Could not get your location. Check the browser permission.');
      },
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 30_000 },
    );
  };

  const search = async () => {
    const q = query.trim();
    if (q.length < 3) return;
    setBusy(true);
    try {
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&q=${encodeURIComponent(q)}`,
        { headers: { Accept: 'application/json' } },
      );
      if (!res.ok) throw new Error('search failed');
      const rows = (await res.json()) as Array<{ display_name: string; lat: string; lon: string }>;
      setResults(
        rows.map((r) => ({
          label: r.display_name,
          latitude: Number(r.lat),
          longitude: Number(r.lon),
        })),
      );
    } catch {
      toast.error('Could not search places right now');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Share location</DialogTitle>
          <DialogDescription>Send where you are now, or search for a place.</DialogDescription>
        </DialogHeader>
        <Button type="button" variant="brand" disabled={busy} onClick={current}>
          <LocateFixed /> Send my current location
        </Button>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void search();
          }}
        >
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search a place or address"
            aria-label="Search a place"
          />
          <Button type="submit" variant="outline" size="icon" disabled={busy} aria-label="Search">
            <Search />
          </Button>
        </form>
        {results ? (
          results.length ? (
            <ul className="max-h-56 space-y-1 overflow-y-auto" aria-label="Places">
              {results.map((place) => (
                <li key={`${place.latitude},${place.longitude}`}>
                  <button
                    type="button"
                    onClick={() =>
                      pick({
                        latitude: place.latitude,
                        longitude: place.longitude,
                        label: place.label.slice(0, 100),
                      })
                    }
                    className="w-full rounded-xl px-3 py-2 text-left text-sm hover:bg-accent"
                  >
                    {place.label}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">No places found.</p>
          )
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

// ── Contact ────────────────────────────────────────────────────────────────────

/** Pick someone from the people you already chat with. */
export function ContactDialog({
  open,
  onOpenChange,
  conversations,
  meId,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  conversations: ConversationDto[];
  meId: string | undefined;
  onPick: (userId: string) => void;
}) {
  const [filter, setFilter] = useState('');
  const people = useMemo(() => {
    const byId = new Map<string, UserSummary>();
    for (const c of conversations) {
      for (const m of c.members)
        if (m.user.id !== meId && m.user.username) byId.set(m.user.id, m.user);
    }
    const needle = filter.trim().toLowerCase();
    return [...byId.values()]
      .filter(
        (u) =>
          !needle ||
          u.displayName.toLowerCase().includes(needle) ||
          u.username?.toLowerCase().includes(needle),
      )
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
  }, [conversations, meId, filter]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Share a contact</DialogTitle>
          <DialogDescription>Choose someone from your chats.</DialogDescription>
        </DialogHeader>
        <Input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Search your contacts"
          aria-label="Search contacts"
        />
        <ul className="max-h-64 space-y-1 overflow-y-auto" aria-label="Contacts">
          {people.map((user) => (
            <li key={user.id}>
              <button
                type="button"
                onClick={() => {
                  onPick(user.id);
                  onOpenChange(false);
                }}
                className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-accent"
              >
                <UserAvatar name={user.displayName} seed={user.id} url={user.avatarUrl} size="sm" />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">{user.displayName}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    @{user.username}
                  </span>
                </span>
              </button>
            </li>
          ))}
          {people.length === 0 ? (
            <li className="px-3 py-4 text-sm text-muted-foreground">No one found.</li>
          ) : null}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

// ── Poll ───────────────────────────────────────────────────────────────────────

export function PollDialog({
  open,
  onOpenChange,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (poll: NonNullable<RichPayload['poll']>) => void;
}) {
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [multiple, setMultiple] = useState(false);
  const filled = options.map((o) => o.trim()).filter(Boolean);
  const valid = question.trim().length > 0 && filled.length >= POLL_OPTIONS_MIN;

  const reset = () => {
    setQuestion('');
    setOptions(['', '']);
    setMultiple(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Create poll</DialogTitle>
          <DialogDescription>Ask a question and let everyone vote.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!valid) return;
            onCreate({ question: question.trim(), options: filled, multiple });
            reset();
            onOpenChange(false);
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="poll-question">Question</Label>
            <Input
              id="poll-question"
              value={question}
              maxLength={200}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Where should we eat?"
            />
          </div>
          <div className="space-y-1.5">
            <Label>Options</Label>
            {options.map((option, i) => (
              <div key={i} className="flex gap-2">
                <Input
                  value={option}
                  maxLength={100}
                  aria-label={`Option ${i + 1}`}
                  placeholder={`Option ${i + 1}`}
                  onChange={(e) =>
                    setOptions(options.map((o, j) => (j === i ? e.target.value : o)))
                  }
                />
                {options.length > POLL_OPTIONS_MIN ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove option ${i + 1}`}
                    onClick={() => setOptions(options.filter((_, j) => j !== i))}
                  >
                    <Trash2 />
                  </Button>
                ) : null}
              </div>
            ))}
            {options.length < POLL_OPTIONS_MAX ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setOptions([...options, ''])}
              >
                <Plus /> Add option
              </Button>
            ) : null}
          </div>
          <div className="flex items-center justify-between">
            <Label htmlFor="poll-multiple">Allow multiple answers</Label>
            <Switch id="poll-multiple" checked={multiple} onCheckedChange={setMultiple} />
          </div>
          <DialogFooter>
            <Button type="submit" variant="brand" disabled={!valid}>
              Send poll
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ── Event ──────────────────────────────────────────────────────────────────────

export function EventDialog({
  open,
  onOpenChange,
  onCreate,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (event: NonNullable<RichPayload['calendarEvent']>) => void;
}) {
  const [title, setTitle] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [place, setPlace] = useState('');
  const [description, setDescription] = useState('');
  const valid = title.trim().length > 0 && startsAt !== '';

  const reset = () => {
    setTitle('');
    setStartsAt('');
    setPlace('');
    setDescription('');
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Create event</DialogTitle>
          <DialogDescription>People in the chat can say if they are going.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!valid) return;
            onCreate({
              title: title.trim(),
              // The picker gives local time with no zone; send an absolute instant.
              startsAt: new Date(startsAt).toISOString(),
              ...(place.trim() ? { place: place.trim() } : {}),
              ...(description.trim() ? { description: description.trim() } : {}),
            });
            reset();
            onOpenChange(false);
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="event-title">Event name</Label>
            <Input
              id="event-title"
              value={title}
              maxLength={100}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="event-start">Date and time</Label>
            <Input
              id="event-start"
              type="datetime-local"
              value={startsAt}
              onChange={(e) => setStartsAt(e.target.value)}
              className={cn(!startsAt && 'text-muted-foreground')}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="event-place">Place (optional)</Label>
            <Input
              id="event-place"
              value={place}
              maxLength={150}
              onChange={(e) => setPlace(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="event-description">Description (optional)</Label>
            <Textarea
              id="event-description"
              value={description}
              maxLength={500}
              rows={3}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="submit" variant="brand" disabled={!valid}>
              Send event
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
