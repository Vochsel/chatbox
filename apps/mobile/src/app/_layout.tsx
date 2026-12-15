import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { Platform } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { DialogHost } from "../components/DialogHost";
import { watchForSignOut } from "../lib/account";
import { api } from "../lib/api";
import { chat, loadConversations } from "../lib/chat";
import { listenForNotificationTaps, registerForPush, setBadge } from "../lib/notifications";
import { startRealtime } from "../lib/realtime";
import { loadBlocks } from "../lib/safety";
import { restoreSession, session, updateSessionUser } from "../lib/session";
import { useTheme } from "../theme";
import { widgetData } from "../widgets/data";
import { syncWidgets } from "../widgets/sync";

void SplashScreen.preventAutoHideAsync().catch(() => {});

// A chat opened from a notification or widget has the conversation list underneath it.
export const unstable_settings = { anchor: "index" };

/** Everything that runs while someone is signed in: sync, realtime, push, widgets. */
function SignedInServices() {
  useEffect(() => {
    void loadConversations().catch(() => {});
    void loadBlocks().catch(() => {});
    void api.me
      .get()
      .then(updateSessionUser)
      .catch(() => {});
    const stopRealtime = startRealtime();
    const stopTaps = listenForNotificationTaps();
    const pushTimer = setTimeout(() => void registerForPush().catch(() => {}), 1500);

    let widgetTimer: ReturnType<typeof setTimeout> | null = null;
    let lastConversations = chat.get().conversations;
    const unsubscribe = chat.subscribe(() => {
      const { conversations, order, loaded } = chat.get();
      if (!loaded || conversations === lastConversations) return;
      lastConversations = conversations;
      if (widgetTimer) clearTimeout(widgetTimer);
      widgetTimer = setTimeout(() => {
        const list = order.map((id) => conversations[id]!).filter(Boolean);
        const data = widgetData(list, session.get().user?.id);
        void syncWidgets(data).catch(() => {});
        void setBadge(data.unread);
      }, 1200);
    });
    return () => {
      stopRealtime();
      stopTaps();
      clearTimeout(pushTimer);
      if (widgetTimer) clearTimeout(widgetTimer);
      unsubscribe();
    };
  }, []);
  return null;
}

export default function RootLayout() {
  const theme = useTheme();
  const status = session.use((s) => s.status);
  const hasName = session.use((s) => !!s.user?.name);

  useEffect(() => {
    void restoreSession();
    return watchForSignOut();
  }, []);
  useEffect(() => {
    if (status !== "loading") void SplashScreen.hideAsync().catch(() => {});
  }, [status]);

  if (status === "loading") return null;

  const base = theme.dark ? DarkTheme : DefaultTheme;
  const navigationTheme = {
    ...base,
    colors: { ...base.colors, primary: theme.accent, background: theme.background, card: theme.background },
  };
  const signedIn = status === "signedIn";

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <KeyboardProvider>
          <ThemeProvider value={navigationTheme}>
            <StatusBar style="auto" />
            {signedIn ? <SignedInServices /> : null}
            <Stack screenOptions={{ headerBackButtonDisplayMode: "minimal", headerShadowVisible: false }}>
              <Stack.Protected guard={!signedIn}>
                <Stack.Screen name="sign-in" options={{ headerShown: false }} />
                <Stack.Screen name="verify" options={{ title: "", headerTransparent: true }} />
              </Stack.Protected>
              <Stack.Protected guard={signedIn && !hasName}>
                <Stack.Screen name="onboarding" options={{ headerShown: false }} />
              </Stack.Protected>
              <Stack.Protected guard={signedIn && hasName}>
                <Stack.Screen name="index" />
                <Stack.Screen
                  name="chat/[id]"
                  options={{
                    // iOS draws its own floating header. The system's edge blur follows the list's
                    // flipped direction and would cover every message.
                    headerShown: Platform.OS !== "ios",
                    scrollEdgeEffects: { top: "hidden", bottom: "hidden", left: "hidden", right: "hidden" },
                  }}
                />
                <Stack.Screen name="details/[id]" options={{ title: "Details" }} />
                <Stack.Screen name="new" options={{ presentation: "modal", title: "New Message", headerShown: Platform.OS !== "ios" }} />
                <Stack.Screen name="settings" options={{ title: "Settings", headerLargeTitle: true }} />
                <Stack.Screen name="agents/index" options={{ title: "Agents", headerLargeTitle: true }} />
                <Stack.Screen name="agents/new" options={{ presentation: "modal", title: "New Agent" }} />
                <Stack.Screen name="agents/[id]" options={{ title: "Agent" }} />
                <Stack.Screen name="blocked" options={{ title: "Blocked" }} />
                <Stack.Screen
                  name="viewer"
                  options={{ presentation: "fullScreenModal", headerShown: false, animation: "fade" }}
                />
              </Stack.Protected>
            </Stack>
            <DialogHost />
          </ThemeProvider>
        </KeyboardProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
