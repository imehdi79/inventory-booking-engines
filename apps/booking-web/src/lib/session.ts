import type { Me } from '@repo/contracts';
import { create } from 'zustand';

const KEY = 'booking-web.token';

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
  user: Me | null;
  setSession: (token: string, user: Me) => void;
  setUser: (user: Me) => void;
  clear: () => void;
}

export const useSession = create<SessionState>((set) => ({
  token: readToken(),
  user: null,
  setSession: (token, user) => {
    writeToken(token);
    set({ token, user });
  },
  setUser: (user) => set({ user }),
  clear: () => {
    writeToken(null);
    set({ token: null, user: null });
  },
}));

/** Hide actions the user lacks permission for (never used to decide which fields to show). */
export function useCan(): (permission: string) => boolean {
  const user = useSession((s) => s.user);
  return (permission) => user?.permissions.includes(permission) ?? false;
}
