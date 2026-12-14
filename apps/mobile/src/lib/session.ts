import type { Session, User } from "@chatbox/protocol";
import { secureStorage } from "./storage";
import { createStore } from "./store";

const KEY = "chatbox.session.v1";

export type SessionState = {
  status: "loading" | "signedOut" | "signedIn";
  accessToken: string | null;
  refreshToken: string | null;
  /** Epoch ms when the access token expires. */
  expiresAt: number;
  user: User | null;
};

const empty: SessionState = { status: "signedOut", accessToken: null, refreshToken: null, expiresAt: 0, user: null };

export const session = createStore<SessionState>({ ...empty, status: "loading" });

export async function restoreSession(): Promise<void> {
  try {
    const raw = await secureStorage.get(KEY);
    if (!raw) return session.set(empty);
    const saved = JSON.parse(raw) as Omit<SessionState, "status">;
    session.set({ ...saved, status: saved.refreshToken ? "signedIn" : "signedOut" });
  } catch {
    session.set(empty);
  }
}

export async function saveSession(next: Session): Promise<void> {
  const state: SessionState = {
    status: "signedIn",
    accessToken: next.access_token,
    refreshToken: next.refresh_token,
    expiresAt: Date.now() + next.expires_in * 1000,
    user: next.user,
  };
  session.set(state);
  await persist(state);
}

export async function updateSessionUser(user: User): Promise<void> {
  const state = { ...session.get(), user };
  session.set(state);
  await persist(state);
}

export async function clearSession(): Promise<void> {
  session.set(empty);
  await secureStorage.remove(KEY);
}

async function persist(state: SessionState) {
  const { status: _status, ...rest } = state;
  await secureStorage.set(KEY, JSON.stringify(rest));
}

export function useMe(): User | null {
  return session.use((s) => s.user);
}
