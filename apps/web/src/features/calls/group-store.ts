import type { CallKind, GroupCallDto, UserSummary } from '@zevora/contracts';
import type { Room } from 'livekit-client';
import { create } from 'zustand';

export type GroupPhase = 'idle' | 'joining' | 'active';

interface GroupCallState {
  phase: GroupPhase;
  conversationId: string | null;
  kind: CallKind;
  room: Room | null;
  /** Bumped whenever the room's people or tracks change, so views re-read the room. */
  tick: number;
  /** Which way your camera faces, so only the selfie view is mirrored. */
  facing: 'user' | 'environment';
  startedAt: number | null;
  /** Calls running right now in the groups we belong to. */
  active: Record<string, GroupCallDto>;
  /** A group call someone just started, offered to us until we answer or dismiss it. */
  incoming: { call: GroupCallDto; from: UserSummary } | null;
  patch: (next: Partial<Omit<GroupCallState, 'patch' | 'setActive'>>) => void;
  setActive: (conversationId: string, call: GroupCallDto | null) => void;
}

export const useGroupCallStore = create<GroupCallState>((set) => ({
  phase: 'idle',
  conversationId: null,
  kind: 'VOICE',
  room: null,
  tick: 0,
  facing: 'user',
  startedAt: null,
  active: {},
  incoming: null,
  patch: (next) => set(next),
  setActive: (conversationId, call) =>
    set((s) => {
      const active = { ...s.active };
      if (call) active[conversationId] = call;
      else delete active[conversationId];
      const incoming =
        s.incoming?.call.conversationId === conversationId && !call ? null : s.incoming;
      return { active, incoming };
    }),
}));
