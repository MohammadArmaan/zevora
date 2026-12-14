'use client';

import {
  POLL_OPTIONS_MAX,
  POLL_OPTIONS_MIN,
  type ConversationDto,
  type Location,
  type UserSummary,
} from '@zevora/contracts';
import { LocateFixed, Plus, Search, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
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
import { UserAvatar } from './user-avatar';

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
