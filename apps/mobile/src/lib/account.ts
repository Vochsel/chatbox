import { clearWidgets } from "../widgets/sync";
import { api } from "./api";
import { chat } from "./chat";
import { setBadge, unregisterPush } from "./notifications";
import { resetSafety } from "./safety";
import { clearSession, session } from "./session";

/** Signs out this device: stops its pushes, revokes the session, forgets local data. */
export async function signOut(): Promise<void> {
  await unregisterPush().catch(() => {});
  // Read after unregistering, which may have refreshed (rotated) the token.
  const refreshToken = session.get().refreshToken;
  if (refreshToken) await api.auth.logout(refreshToken).catch(() => {});
  await clearLocal();
}

export async function deleteAccount(): Promise<void> {
  await unregisterPush().catch(() => {});
  await api.me.delete();
  await clearLocal();
}

async function clearLocal() {
  await clearSession();
  await forgetLocalData();
}

async function forgetLocalData() {
  chat.set({ conversations: {}, order: [], loaded: false, threads: {}, typing: {}, freshEffects: {}, viewing: null });
  resetSafety();
  await clearWidgets().catch(() => {});
  await setBadge(0);
}

/**
 * When the server ends the session (signed out elsewhere, account deleted),
 * forget this account's messages here too. Call once at startup.
 */
export function watchForSignOut(): () => void {
  let signedIn = session.get().status === "signedIn";
  return session.subscribe(() => {
    const now = session.get().status === "signedIn";
    if (signedIn && !now) void forgetLocalData();
    signedIn = now;
  });
}
