'use client';

import { useMutation, useQuery } from '@tanstack/react-query';
import { AI_DRAFT_MAX, ASSISTANT_NAME } from '@zevora/contracts';
import { Loader2, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { errorMessage } from '@/lib/api/errors';
import { aiApi } from '../ai';

/** The sparkle button: finishes what you typed, or suggests replies. You still press send. */
export function SuggestButton({
  conversationId,
  draft,
  onPick,
}: {
  conversationId: string;
  draft: string;
  onPick: (text: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const suggest = useMutation({
    mutationFn: (text: string) => aiApi.suggest(conversationId, text.slice(0, AI_DRAFT_MAX)),
  });
  const typing = draft.trim().length > 0;
  const label = typing ? 'Finish my message' : 'Suggest a reply';
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) suggest.mutate(draft);
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="rounded-full text-muted-foreground"
          aria-label={label}
          title={label}
        >
          <Sparkles />
        </Button>
      </PopoverTrigger>
      <PopoverContent side="top" align="end" className="w-80 p-2">
        <p className="px-2 pb-1 text-xs font-semibold text-primary">{label}</p>
        {suggest.isPending ? (
          <p className="flex items-center gap-2 px-2 py-3 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Cooking…
          </p>
        ) : suggest.isError ? (
          <p role="alert" className="px-2 py-2 text-sm text-destructive">
            {errorMessage(suggest.error)}
          </p>
        ) : (
          suggest.data?.suggestions.map((text, i) => (
            <button
              key={i}
              type="button"
              className="block w-full rounded-xl px-3 py-2 text-left text-sm hover:bg-accent"
              onClick={() => {
                setOpen(false);
                onPick(text);
              }}
            >
              {text}
            </button>
          ))
        )}
      </PopoverContent>
    </Popover>
  );
}

/** A private summary: only the person who asked sees it. */
export function SummaryDialog({
  conversationId,
  request,
  onClose,
}: {
  conversationId: string;
  /** Set to open; `afterSeq` limits it to what you missed. */
  request: { afterSeq?: number } | undefined;
  onClose: () => void;
}) {
  const summary = useQuery({
    queryKey: ['ai-summary', conversationId, request?.afterSeq ?? 'recent'],
    queryFn: () => aiApi.summary(conversationId, request?.afterSeq),
    enabled: !!request,
    gcTime: 0,
    retry: false,
  });
  return (
    <Dialog open={!!request} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {request?.afterSeq === undefined ? 'What’s going on' : 'What you missed'}
          </DialogTitle>
          <DialogDescription>
            Written by {ASSISTANT_NAME} for you only. It can get things wrong, so check anything
            important.
          </DialogDescription>
        </DialogHeader>
        {summary.isFetching ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Reading the chat…
          </p>
        ) : summary.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(summary.error)}
          </p>
        ) : summary.data ? (
          <div className="scroll-slim max-h-[60vh] overflow-y-auto text-sm">
            <p className="whitespace-pre-wrap">{summary.data.summary}</p>
            <p className="mt-3 text-xs text-muted-foreground">
              Based on {summary.data.messageCount} messages.
            </p>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
