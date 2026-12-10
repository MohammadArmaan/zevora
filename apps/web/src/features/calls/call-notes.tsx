'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ASSISTANT_NAME, type CallNotesDto, type CallNotesState } from '@zevora/contracts';
import { NotebookPen, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useMe } from '@/features/auth/api';
import { ApiError, errorMessage } from '@/lib/api/errors';
import { cn } from '@/lib/utils';
import { useConversation } from '../chat/api';
import { notesApi, notesKey } from './notes-api';
import { recordSpeech, type Mic } from './notes-recorder';

const button =
  'rounded-full px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:outline-none disabled:opacity-50';
const primary = cn(button, 'bg-white text-neutral-900 hover:bg-white/85');
const quiet = cn(button, 'bg-white/15 text-white hover:bg-white/25');
const card = 'w-72 max-w-[calc(100vw-2rem)] rounded-2xl bg-neutral-800/95 p-3 text-white shadow-xl';

/** Sends your speech while you have agreed to the notes. */
function useRecording(conversationId: string, on: boolean, getMic: Mic) {
  useEffect(() => {
    if (!on) return;
    const send = (audio: Blob, at: number, retry: boolean) => {
      notesApi.audio(conversationId, audio, at).catch((error: unknown) => {
        // The free tier is shared: wait a moment and try that piece once more.
        if (retry && error instanceof ApiError && error.status === 429) {
          setTimeout(() => send(audio, at, false), 20_000);
        }
      });
    };
    return recordSpeech(getMic, (audio, at) => send(audio, at, true));
  }, [conversationId, on, getMic]);
}

/** Note taking on the current call: start it, agree to it, peek at it, stop it. */
export function CallNotes({ conversationId, getMic }: { conversationId: string; getMic: Mic }) {
  const queryClient = useQueryClient();
  const meId = useMe().data?.id ?? '';
  const state = useQuery({
    queryKey: notesKey(conversationId),
    queryFn: () => notesApi.state(conversationId),
    refetchOnMount: 'always',
  }).data;
  const notes = state?.notes ?? null;
  const included = !!notes?.consented.includes(meId);
  useRecording(conversationId, included && !notes?.ending, getMic);

  const keep = (next: CallNotesDto) =>
    queryClient.setQueryData<CallNotesState>(notesKey(conversationId), {
      available: true,
      notes: next,
    });
  const failed = (error: unknown) => toast.error(errorMessage(error));
  const consent = useMutation({
    mutationFn: (agree: boolean) => notesApi.consent(conversationId, agree),
    onSuccess: keep,
    onError: failed,
  });
  const peek = useMutation({
    mutationFn: () => notesApi.soFar(conversationId),
    onError: failed,
  });
  const stop = useMutation({ mutationFn: () => notesApi.stop(conversationId), onError: failed });

  // The notes disappearing means they have been written into the chat (if anything was said).
  const had = useRef(false);
  const { reset } = peek;
  useEffect(() => {
    if (had.current && !notes) {
      toast.success('Call notes are done. Look in the chat.');
      reset();
    }
    had.current = !!notes;
  }, [notes, reset]);

  if (!state?.available && !notes) return null;
  if (!notes) return <Start conversationId={conversationId} onStarted={keep} />;

  const { noteTaker } = notes;
  if (notes.ending) {
    return (
      <p className={card} role="status">
        {noteTaker.emoji} Writing the notes…
      </p>
    );
  }

  if (!included && !notes.declined.includes(meId)) {
    return (
      <div className={card} role="alertdialog" aria-label="Call notes">
        <p className="text-sm font-semibold">
          {notes.startedByName} started notes with {noteTaker.emoji} {noteTaker.name}
        </p>
        <p className="mt-1 text-xs text-white/70">
          If you agree, what you say is sent to Groq, written down and summarised into this chat.
        </p>
        <div className="mt-3 flex gap-2">
          <button type="button" className={primary} onClick={() => consent.mutate(true)}>
            Include my voice
          </button>
          <button type="button" className={quiet} onClick={() => consent.mutate(false)}>
            No thanks
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={card} role="group" aria-label="Call notes">
      <p className="flex items-center gap-2 text-sm font-semibold" role="status">
        <span className={cn('size-2 rounded-full', included ? 'bg-red-500' : 'bg-white/40')} />
        {noteTaker.name} is taking notes
      </p>
      <p className="mt-1 text-xs text-white/70">
        {included ? 'Your voice is included.' : 'Your voice is not included.'}
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          className={quiet}
          disabled={peek.isPending}
          onClick={() => peek.mutate()}
        >
          {peek.isPending ? 'Reading…' : 'Summary so far'}
        </button>
        <button type="button" className={quiet} onClick={() => consent.mutate(!included)}>
          {included ? 'Leave me out' : 'Include me'}
        </button>
        <button
          type="button"
          className={quiet}
          disabled={stop.isPending}
          onClick={() => stop.mutate()}
        >
          Stop notes
        </button>
      </div>
      {peek.data ? (
        <div className="relative mt-2 rounded-xl bg-black/40 p-3 pr-7">
          <p className="max-h-52 overflow-y-auto text-xs whitespace-pre-wrap">
            {peek.data.summary}
          </p>
          <button
            type="button"
            aria-label="Close summary"
            className="absolute top-2 right-2 text-white/60 hover:text-white"
            onClick={() => peek.reset()}
          >
            <X className="size-3.5" />
          </button>
        </div>
      ) : null}
    </div>
  );
}

function Start({
  conversationId,
  onStarted,
}: {
  conversationId: string;
  onStarted: (notes: CallNotesDto) => void;
}) {
  const bots = useConversation(conversationId).data?.bots ?? [];
  const [choosing, setChoosing] = useState(false);
  const start = useMutation({
    mutationFn: (botId: string) => notesApi.start(conversationId, botId),
    onSuccess: onStarted,
    onError: (error) => toast.error(errorMessage(error)),
  });
  const takers = [{ id: 'zevora', emoji: '✨', name: ASSISTANT_NAME }, ...bots];

  if (!choosing) {
    return (
      <button
        type="button"
        className={cn(quiet, 'flex items-center gap-1.5')}
        onClick={() => setChoosing(true)}
      >
        <NotebookPen className="size-3.5" /> Take notes
      </button>
    );
  }
  return (
    <div className={card} role="group" aria-label="Choose who takes notes">
      <p className="text-sm font-semibold">Who takes the notes?</p>
      <p className="mt-1 text-xs text-white/70">
        Everyone is asked first. Speech is sent to Groq; the audio is not stored.
      </p>
      <div className="mt-2 flex flex-wrap gap-2">
        {takers.map((taker) => (
          <button
            key={taker.id}
            type="button"
            className={primary}
            disabled={start.isPending}
            onClick={() => start.mutate(taker.id)}
          >
            {taker.emoji} {taker.name}
          </button>
        ))}
        <button type="button" className={quiet} onClick={() => setChoosing(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
}
