import type { ConfigContext, ExpoConfig } from "expo/config";

/**
 * Everything that differs between your build and someone else's comes from
 * the environment, so forks can ship their own app without editing this file.
 *
 *   EXPO_PUBLIC_API_URL  where the Chatbox server runs (default: your dev machine, port 8787)
 *   CHATBOX_BUNDLE_ID    iOS bundle id and Android package (default app.chatbox.mobile)
 *   EAS_PROJECT_ID       from `eas init`; needed for push notifications
 *   APPLE_TEAM_ID        signs the widget extension alongside the app
 */
const bundleId = process.env.CHATBOX_BUNDLE_ID ?? "app.chatbox.mobile";
const appGroup = `group.${bundleId}`;

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: "Chatbox",
  slug: "chatbox",
  scheme: "chatbox",
  version: "0.1.0",
  orientation: "portrait",
  icon: "./assets/images/icon.png",
  userInterfaceStyle: "automatic",
  ios: {
    bundleIdentifier: bundleId,
    icon: "./assets/expo.icon",
    supportsTablet: true,
    appleTeamId: process.env.APPLE_TEAM_ID,
    entitlements: {
      "com.apple.security.application-groups": [appGroup],
    },
    infoPlist: {
      UIBackgroundModes: ["remote-notification"],
      ITSAppUsesNonExemptEncryption: false,
    },
  },
  android: {
    package: bundleId,
    adaptiveIcon: {
      backgroundImage: "./assets/images/android-icon-background.png",
      foregroundImage: "./assets/images/android-icon-foreground.png",
      monochromeImage: "./assets/images/android-icon-monochrome.png",
    },
    predictiveBackGestureEnabled: false,
    googleServicesFile: process.env.GOOGLE_SERVICES_JSON,
    permissions: ["android.permission.RECORD_AUDIO", "android.permission.POST_NOTIFICATIONS"],
    // Chatbox only reads contacts, and never draws over other apps.
    blockedPermissions: ["android.permission.WRITE_CONTACTS", "android.permission.SYSTEM_ALERT_WINDOW"],
  },
  web: {
    output: "single",
    favicon: "./assets/images/favicon.png",
  },
  plugins: [
    "expo-router",
    [
      "expo-splash-screen",
      {
        image: "./assets/images/splash-icon.png",
        imageWidth: 76,
        backgroundColor: "#FFFFFF",
        dark: { backgroundColor: "#000000" },
      },
    ],
    ["expo-notifications", { color: "#0A84FF" }],
    [
      "expo-audio",
      {
        microphonePermission: "Chatbox uses the microphone to record audio messages.",
        // Audio messages play in the app only: no background audio mode or media service.
        enableBackgroundPlayback: false,
      },
    ],
    ["expo-video", { supportsPictureInPicture: true }],
    [
      "expo-image-picker",
      {
        photosPermission: "Chatbox lets you send photos and videos from your library.",
        cameraPermission: "Chatbox lets you take photos and videos to send.",
        microphonePermission: "Chatbox records sound when you take a video.",
      },
    ],
    ["expo-contacts", { contactsPermission: "Chatbox shows which of your contacts are on Chatbox." }],
    // Tokens are stored without biometrics, so no Face ID prompt string.
    ["expo-secure-store", { faceIDPermission: false }],
    "@bacons/apple-targets",
    [
      "react-native-android-widget",
      {
        widgets: [
          {
            name: "RecentChats",
            label: "Recent Chats",
            description: "Your latest conversations at a glance.",
            minWidth: "250dp",
            minHeight: "110dp",
            targetCellWidth: 4,
            targetCellHeight: 2,
            resizeMode: "horizontal|vertical",
            updatePeriodMillis: 1_800_000,
          },
        ],
      },
    ],
  ],
  experiments: {
    reactCompiler: false,
  },
  extra: {
    apiUrl: process.env.EXPO_PUBLIC_API_URL,
    appGroup,
    eas: process.env.EAS_PROJECT_ID ? { projectId: process.env.EAS_PROJECT_ID } : undefined,
  },
});
