import type { Me } from '@repo/contracts';
import { create } from 'zustand';

const KEY = 'inventory.token';

function readToken(): string | null {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function writeToken(token: string | null): void {
  try {
    if (token) sessionStorage.setItem(KEY, token);
    else sessionStorage.removeItem(KEY);
  } catch {
    // storage blocked: the session just lives in memory
  }
}

interface SessionState {
  token: string | null;
  me: Me | null;
  login: (token: string, me: Me) => void;
  setMe: (me: Me) => void;
  clear: () => void;
}

export const useSession = create<SessionState>((set) => ({
  token: readToken(),
  me: null,
  login: (token, me) => {
    writeToken(token);
    set({ token, me });
  },
  setMe: (me) => set({ me }),
  clear: () => {
    writeToken(null);
    set({ token: null, me: null });
  },
}));

/** UX only: the API enforces permissions. */
export function useCan(permission: string): boolean {
  return useSession((s) => s.me?.permissions.includes(permission) ?? false);
}
