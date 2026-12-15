import type { CallDto, CallKind, UserSummary } from '@zevora/contracts';
import { create } from 'zustand';

export type CallPhase = 'idle' | 'outgoing' | 'incoming' | 'connecting' | 'active';

export interface CallPeer {
  id: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface RemoteMedia {
  audio: boolean;
  video: boolean;
  screen: boolean;
}

interface CallState {
  phase: CallPhase;
  call: CallDto | null;
  kind: CallKind;
  peer: CallPeer | null;
  micOn: boolean;
  camOn: boolean;
  /** Which way the camera faces: selfie ('user') or the back one ('environment'). */
  facing: 'user' | 'environment';
  screenOn: boolean;
  remote: RemoteMedia;
  startedAt: number | null;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  /** A one-line result of the last call ("Call declined"), shown briefly. */
  notice: string | null;
  patch: (next: Partial<Omit<CallState, 'patch' | 'reset'>>) => void;
  reset: (notice?: string | null) => void;
}

const BLANK = {
  phase: 'idle' as CallPhase,
  call: null,
  kind: 'VOICE' as CallKind,
  peer: null,
  micOn: true,
  camOn: false,
  facing: 'user' as const,
  screenOn: false,
  remote: { audio: true, video: false, screen: false },
  startedAt: null,
  localStream: null,
  remoteStream: null,
};

export const useCallStore = create<CallState>((set) => ({
  ...BLANK,
  notice: null,
  patch: (next) => set(next),
  reset: (notice = null) => set({ ...BLANK, notice }),
}));

export const toPeer = (user: UserSummary | CallPeer): CallPeer => ({
  id: user.id,
  displayName: user.displayName,
  avatarUrl: user.avatarUrl,
});
