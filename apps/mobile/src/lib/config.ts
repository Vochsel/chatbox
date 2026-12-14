import Constants from "expo-constants";
import { Platform } from "react-native";

/**
 * Where the Chatbox server is. Set EXPO_PUBLIC_API_URL for real builds; in
 * development the app talks to `wrangler dev` on the machine running Metro.
 */
export const API_URL: string = (() => {
  const configured = process.env.EXPO_PUBLIC_API_URL ?? (Constants.expoConfig?.extra?.apiUrl as string | undefined);
  if (configured) return configured.replace(/\/$/, "");
  if (Platform.OS === "web" && typeof window !== "undefined") {
    return `${window.location.protocol}//${window.location.hostname}:8787`;
  }
  const host = Constants.expoConfig?.hostUri?.split(":")[0];
  return `http://${host ?? "localhost"}:8787`;
})();

export const WS_URL = API_URL.replace(/^http/, "ws");

export const APP_GROUP: string =
  (Constants.expoConfig?.extra?.appGroup as string | undefined) ?? "group.app.chatbox.mobile";

export const EAS_PROJECT_ID: string | undefined =
  (Constants.expoConfig?.extra?.eas as { projectId?: string } | undefined)?.projectId ?? Constants.easConfig?.projectId;

/** Matches the server: people can edit for 15 minutes and unsend for 2. */
export const EDIT_WINDOW_MS = 15 * 60_000;
export const MAX_EDITS = 5;
export const UNSEND_WINDOW_MS = 2 * 60_000;

/**
 * Links the App Store and Play Store expect an app with messaging to show.
 * Leave them unset and the rows are hidden.
 */
const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, string | undefined>;
export const SUPPORT_URL = process.env.EXPO_PUBLIC_SUPPORT_URL ?? extra.supportUrl;
export const TERMS_URL = process.env.EXPO_PUBLIC_TERMS_URL ?? extra.termsUrl;
export const PRIVACY_URL = process.env.EXPO_PUBLIC_PRIVACY_URL ?? extra.privacyUrl;
