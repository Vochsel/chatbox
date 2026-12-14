import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import { Platform } from "react-native";
import { api } from "./api";
import { chat, send } from "./chat";
import { EAS_PROJECT_ID } from "./config";
import { secureStorage } from "./storage";

const TOKEN_KEY = "chatbox.push-token";

// Don't banner messages for the conversation that is already on screen.
Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const conversationId = notification.request.content.data?.conversation_id;
    const onScreen = typeof conversationId === "string" && chat.get().viewing === conversationId;
    return {
      shouldShowBanner: !onScreen,
      shouldShowList: !onScreen,
      shouldPlaySound: !onScreen,
      shouldSetBadge: true,
    };
  },
});

/** Asks for permission, registers this device's push token with the server. */
export async function registerForPush(): Promise<void> {
  if (Platform.OS === "web" || !Device.isDevice) return;
  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync("messages", {
      name: "Messages",
      importance: Notifications.AndroidImportance.HIGH,
      vibrationPattern: [0, 200, 120, 200],
      lightColor: "#0A84FF",
      showBadge: true,
    });
  }
  // A "Reply" action with a text field, so people can answer from the banner.
  await Notifications.setNotificationCategoryAsync("message", [
    {
      identifier: "reply",
      buttonTitle: "Reply",
      textInput: { submitButtonTitle: "Send", placeholder: "Message" },
      options: { opensAppToForeground: false },
    },
  ]);

  let { status } = await Notifications.getPermissionsAsync();
  if (status !== "granted") status = (await Notifications.requestPermissionsAsync()).status;
  if (status !== "granted") return;
  if (!EAS_PROJECT_ID) {
    console.warn("Push notifications need EAS_PROJECT_ID (run `eas init`).");
    return;
  }
  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: EAS_PROJECT_ID });
  await api.me.addPushToken(token, Platform.OS === "ios" ? "ios" : "android");
  await secureStorage.set(TOKEN_KEY, token);
}

/** Forget this device on sign-out, so its owner's next account doesn't get these messages. */
export async function unregisterPush(): Promise<void> {
  const token = await secureStorage.get(TOKEN_KEY);
  if (!token) return;
  await api.me.removePushToken(token).catch(() => {});
  await secureStorage.remove(TOKEN_KEY);
}

function handleResponse(response: Notifications.NotificationResponse) {
  // Handle each tap once: a later launch mustn't reopen the same chat.
  Notifications.clearLastNotificationResponse();
  const data = response.notification.request.content.data as { conversation_id?: string } | undefined;
  const conversationId = data?.conversation_id;
  if (!conversationId) return;
  if (response.actionIdentifier === "reply") {
    const text = response.userText?.trim();
    if (text) void send(conversationId, { text });
    // Android leaves the notification up after an inline reply.
    void Notifications.dismissNotificationAsync(response.notification.request.identifier).catch(() => {});
    return;
  }
  if (response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
  if (chat.get().viewing === conversationId) return;
  router.push({ pathname: "/chat/[id]", params: { id: conversationId } });
}

/** Opens the conversation when a notification is tapped, including the one that launched the app. */
export function listenForNotificationTaps(): () => void {
  if (Platform.OS === "web") return () => {};
  const last = Notifications.getLastNotificationResponse();
  if (last) handleResponse(last);
  const subscription = Notifications.addNotificationResponseReceivedListener(handleResponse);
  return () => subscription.remove();
}

export async function setBadge(count: number): Promise<void> {
  if (Platform.OS === "web") return;
  await Notifications.setBadgeCountAsync(count).catch(() => {});
}
