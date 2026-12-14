import { clearWidgets } from "../widgets/sync";
import { api } from "./api";
import { chat } from "./chat";
import { setBadge, unregisterPush } from "./notifications";
import { resetSafety } from "./safety";
import { clearSession, session } from "./session";

/** Signs out this device: stops its pushes, revokes the session, forgets local data. */
export async function signOut(): Promise<void> {
  const refreshToken = session.get().refreshToken;
  await unregisterPush().catch(() => {});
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
  chat.set({ conversations: {}, order: [], loaded: false, threads: {}, typing: {}, freshEffects: {}, viewing: null });
  resetSafety();
  await clearWidgets().catch(() => {});
  await setBadge(0);
}
