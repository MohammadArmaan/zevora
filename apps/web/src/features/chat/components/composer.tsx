'use client';

import { useQueryClient } from '@tanstack/react-query';
import { SendHorizontal } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { MESSAGE_BODY_MAX } from '@zevora/contracts';
import { sendMessage, sendTyping } from '../actions';

const TYPING_REFRESH_MS = 2500;
const TYPING_IDLE_MS = 4000;

export function Composer({
  conversationId,
  onSent,
}: {
  conversationId: string;
  onSent?: () => void;
}) {
  const queryClient = useQueryClient();
  const [text, setText] = useState('');
  const ref = useRef<HTMLTextAreaElement>(null);
  const lastTypingEmit = useRef(0);
  const idleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const stopTyping = () => {
    clearTimeout(idleTimer.current);
    if (lastTypingEmit.current) sendTyping(conversationId, false);
    lastTypingEmit.current = 0;
  };

  // Leaving the conversation must not leave a stale "typing…" for the other side.
  useEffect(() => () => stopTyping(), [conversationId]); // eslint-disable-line react-hooks/exhaustive-deps

  const resize = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  };

  const onChange = (value: string) => {
    setText(value);
    requestAnimationFrame(resize);
    if (!value.trim()) return stopTyping();
    const now = Date.now();
    if (now - lastTypingEmit.current > TYPING_REFRESH_MS) {
      lastTypingEmit.current = now;
      sendTyping(conversationId, true);
    }
    clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(stopTyping, TYPING_IDLE_MS);
  };

  const submit = () => {
    const body = text.trim();
    if (!body) return;
    stopTyping();
    setText('');
    requestAnimationFrame(resize);
    void sendMessage(queryClient, conversationId, body);
    onSent?.();
    ref.current?.focus();
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className="glass-strong mx-3 mb-3 flex items-end gap-2 rounded-3xl p-2 md:mx-5 md:mb-5"
    >
      <textarea
        ref={ref}
        value={text}
        rows={1}
        maxLength={MESSAGE_BODY_MAX}
        placeholder="Write a message"
        aria-label="Message"
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit();
          }
        }}
        className="max-h-40 min-h-10 flex-1 resize-none bg-transparent px-3 py-2 text-[15px] outline-none placeholder:text-muted-foreground"
      />
      <Button
        type="submit"
        size="icon"
        variant="brand"
        className="rounded-full"
        disabled={!text.trim()}
        aria-label="Send"
      >
        <SendHorizontal />
      </Button>
    </form>
  );
}
