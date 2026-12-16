'use client';

import { WORKSPACE_UPDATE_MAX_BYTES } from '@zevora/contracts';
import { useEffect, useRef, useState } from 'react';
import {
  applyAwarenessUpdate,
  Awareness,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from 'y-protocols/awareness';
import * as Y from 'yjs';
import { liveSocket } from '@/features/chat/live';
import { emitWithAck } from '@/features/chat/socket';
import { useChatStore } from '@/stores/chat-store';

/** Marks changes that came from the server, so they are not sent back. */
const REMOTE = 'remote';
const SEND_EVERY_MS = 250;
const CURSOR_EVERY_MS = 60;
/** Stable colour per person, readable on light and dark. */
const COLORS = ['#2563eb', '#db2777', '#059669', '#d97706', '#7c3aed', '#dc2626', '#0891b2'];

export function colorFor(userId: string): string {
  let hash = 0;
  for (const char of userId) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return COLORS[hash % COLORS.length]!;
}

export interface Peer {
  clientId: number;
  name: string;
  color: string;
}

export type DocStatus = 'connecting' | 'ready' | 'denied';

/**
 * A board or file, kept in step with everyone who has it open. Edits made while offline stay in
 * the document and are sent on reconnect.
 */
export function useSharedDoc(id: string, me: { id: string; name: string }) {
  const [{ doc, awareness }] = useState(() => {
    const doc = new Y.Doc();
    return { doc, awareness: new Awareness(doc) };
  });
  const connection = useChatStore((s) => s.connection);
  const [status, setStatus] = useState<DocStatus>('connecting');
  /** The stored content has arrived at least once. */
  const [loaded, setLoaded] = useState(false);
  const [canEdit, setCanEdit] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [peers, setPeers] = useState<Peer[]>([]);
  const dispose = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    // Delayed, so that React remounting the effect does not destroy what it is about to use.
    clearTimeout(dispose.current);
    return () => {
      dispose.current = setTimeout(() => {
        awareness.destroy();
        doc.destroy();
      });
    };
  }, [awareness, doc]);

  useEffect(() => {
    const color = colorFor(me.id);
    awareness.setLocalStateField('user', { name: me.name, color, colorLight: `${color}33` });
    const listPeers = () => {
      const next: Peer[] = [];
      for (const [clientId, state] of awareness.getStates()) {
        const user = (state as { user?: { name: string; color: string } }).user;
        if (clientId !== doc.clientID && user) next.push({ clientId, ...user });
      }
      setPeers((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
    };
    awareness.on('change', listPeers);
    return () => awareness.off('change', listPeers);
  }, [awareness, doc, me.id, me.name]);

  useEffect(() => {
    const socket = liveSocket.get();
    if (connection !== 'online' || !socket) return;
    let active = true;
    let joined = false;
    let sending = false;
    let editable = false;
    let outbox: Uint8Array[] = [];
    let sendTimer: ReturnType<typeof setTimeout> | undefined;
    let cursorTimer: ReturnType<typeof setTimeout> | undefined;

    const schedule = (ms = SEND_EVERY_MS) => {
      sendTimer ??= setTimeout(() => void flush(), ms);
    };

    const flush = async () => {
      sendTimer = undefined;
      if (!active || !joined || !editable || sending || outbox.length === 0) return;
      const update = Y.mergeUpdates(outbox);
      outbox = [];
      if (update.byteLength > WORKSPACE_UPDATE_MAX_BYTES) {
        setProblem('That change was too large to share. Undo it, or add it in smaller pieces.');
        return;
      }
      sending = true;
      try {
        const ack = await emitWithAck(socket, 'workspace:update', { id, update });
        if (ack.ok) setProblem(undefined);
        else if (ack.error.retryable) outbox.unshift(update);
        else setProblem(ack.error.message);
      } catch {
        outbox.unshift(update);
      }
      sending = false;
      if (outbox.length) schedule(1_000);
    };

    const join = async () => {
      joined = false;
      try {
        const ack = await emitWithAck<{ state: ArrayBuffer; canEdit: boolean }>(
          socket,
          'workspace:join',
          { id, clientId: doc.clientID },
        );
        if (!active) return;
        if (!ack.ok) {
          if (ack.error.retryable) sendTimer = setTimeout(() => void join(), 3_000);
          else setStatus('denied');
          return;
        }
        const state = new Uint8Array(ack.data.state);
        Y.applyUpdate(doc, state, REMOTE);
        joined = true;
        editable = ack.data.canEdit;
        setCanEdit(editable);
        setLoaded(true);
        setStatus('ready');
        // Whatever the server does not have yet: typed offline, or before the join finished.
        const missing = Y.encodeStateAsUpdate(doc, Y.encodeStateVectorFromUpdate(state));
        outbox = missing.byteLength > 2 ? [missing] : [];
        sendTimer = undefined;
        if (outbox.length) schedule(0);
        sendCursor([doc.clientID]);
      } catch {
        if (active) sendTimer = setTimeout(() => void join(), 3_000);
      }
    };

    const onDocUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin === REMOTE) return;
      outbox.push(update);
      if (joined) schedule();
    };

    const sendCursor = (clients: number[]) => {
      if (!joined) return;
      socket.emit('workspace:awareness', {
        id,
        update: encodeAwarenessUpdate(awareness, clients),
      });
    };
    const onCursor = (_: unknown, origin: unknown) => {
      if (origin === REMOTE) return;
      // Trailing: the latest position is what goes.
      cursorTimer ??= setTimeout(() => {
        cursorTimer = undefined;
        sendCursor([doc.clientID]);
      }, CURSOR_EVERY_MS);
    };

    const onUpdate = (event: { id: string; update: Uint8Array | ArrayBuffer }) => {
      if (event.id === id) Y.applyUpdate(doc, new Uint8Array(event.update), REMOTE);
    };
    const onAwareness = (event: { id: string; update: Uint8Array | ArrayBuffer }) => {
      if (event.id === id) {
        applyAwarenessUpdate(awareness, new Uint8Array(event.update), REMOTE);
      }
    };
    const onPeerJoined = (event: { id: string }) => {
      if (event.id === id) sendCursor([doc.clientID]);
    };
    const onPeerLeft = (event: { id: string; clientId: number }) => {
      if (event.id === id) removeAwarenessStates(awareness, [event.clientId], REMOTE);
    };
    const onReset = (event: { id: string }) => {
      if (event.id === id) void join();
    };

    doc.on('update', onDocUpdate);
    awareness.on('update', onCursor);
    socket.on('workspace:update', onUpdate);
    socket.on('workspace:awareness', onAwareness);
    socket.on('workspace:peer-joined', onPeerJoined);
    socket.on('workspace:peer-left', onPeerLeft);
    socket.on('workspace:reset', onReset);
    void join();

    return () => {
      // Send the last keystrokes before leaving.
      if (joined && editable && outbox.length && socket.connected) {
        const update = Y.mergeUpdates(outbox);
        if (update.byteLength <= WORKSPACE_UPDATE_MAX_BYTES) {
          socket.emit('workspace:update', { id, update }, () => {});
        }
      }
      active = false;
      clearTimeout(sendTimer);
      clearTimeout(cursorTimer);
      doc.off('update', onDocUpdate);
      awareness.off('update', onCursor);
      socket.off('workspace:update', onUpdate);
      socket.off('workspace:awareness', onAwareness);
      socket.off('workspace:peer-joined', onPeerJoined);
      socket.off('workspace:peer-left', onPeerLeft);
      socket.off('workspace:reset', onReset);
      if (socket.connected) socket.emit('workspace:leave', { id });
      removeAwarenessStates(
        awareness,
        [...awareness.getStates().keys()].filter((client) => client !== doc.clientID),
        REMOTE,
      );
    };
  }, [id, doc, awareness, connection]);

  return {
    doc,
    awareness,
    status: connection === 'online' ? status : status === 'denied' ? status : 'connecting',
    loaded,
    canEdit,
    problem,
    peers,
  } as const;
}

export type SharedDoc = ReturnType<typeof useSharedDoc>;
