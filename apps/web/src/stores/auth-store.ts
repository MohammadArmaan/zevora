import { create } from 'zustand';

type Status = 'loading' | 'authenticated' | 'anonymous';

interface AuthState {
  status: Status;
  /** Access token lives only in memory (never localStorage) — see docs/SECURITY.md §2. */
  accessToken: string | null;
  setSession: (accessToken: string) => void;
  clearSession: () => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  status: 'loading',
  accessToken: null,
  setSession: (accessToken) => set({ accessToken, status: 'authenticated' }),
  clearSession: () => set({ accessToken: null, status: 'anonymous' }),
}));
