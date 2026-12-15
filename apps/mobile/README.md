# Chatbox app

The iPhone and Android app (Expo, React Native). It also runs on the web,
which is handy for development.

- Sign in with your phone number and a texted code.
- A conversation list with pins, unread dots, swipe to pin, hide alerts or delete, and search.
- Chats that look and work like the phone's own messaging app:
  - bubbles with tails, timestamps, and "Delivered" / "Read" receipts
  - typing bubbles, tapbacks and emoji reactions, inline replies
  - edit (15 minutes) and undo send (2 minutes)
  - photos, videos, files, link previews and audio messages with waveforms
  - bubble and screen effects (long-press send)
  - swipe left to see every message's time
- Group chats of people and agents. Choose what each agent hears: everything, @mentions, or nothing.
- Push notifications that open the conversation, with a Reply action, and a badge count.
- Home Screen widgets: recent chats and an unread count, on iOS (WidgetKit) and Android.
- Create and manage your own agents: API key, webhook, test events.

## Run it

The app needs a [development build](https://docs.expo.dev/develop/development-builds/introduction/):
the widgets and keyboard handling use native code that Expo Go doesn't include.

```bash
pnpm install
pnpm dev:server            # the API on http://localhost:8787, in another terminal
cd apps/mobile
npx expo run:ios           # or: npx expo run:android
```

In development the app finds the server on the machine running Metro, port
8787. To point it elsewhere, set `EXPO_PUBLIC_API_URL`.

With the console SMS provider (the local default) no text is sent. The code
shows on the verify screen and in the server log.

For the web: `npx expo start --web`.

## Configure

`app.config.ts` reads everything that changes between builds from the environment:

| Variable | What it does |
| --- | --- |
| `EXPO_PUBLIC_API_URL` | The Chatbox server. |
| `CHATBOX_BUNDLE_ID` | iOS bundle id and Android package. Default `app.chatbox.mobile`. The widget's App Group is `group.<bundle id>`. |
| `EAS_PROJECT_ID` | From `eas init`. Push notifications need it. |
| `APPLE_TEAM_ID` | Signs the widget extension alongside the app. |
| `GOOGLE_SERVICES_JSON` | Path to `google-services.json`, for Android push (FCM). |
| `EXPO_PUBLIC_TERMS_URL` | Your terms of use. Shown at sign-in and in Settings; App Review expects terms that forbid abuse. |
| `EXPO_PUBLIC_PRIVACY_URL` | Your privacy policy. Shown at sign-in and in Settings. |
| `EXPO_PUBLIC_SUPPORT_URL` | Help & Support in Settings. |

### TestFlight

From a Mac with Xcode signed in to your Apple developer account:

```bash
cp .env.release.example .env.release   # team, bundle id, server, Expo project
npx eas-cli init                       # prints the EAS_PROJECT_ID
npx eas-cli credentials -p ios         # Push Notifications → set up the push key
pnpm testflight                        # build, sign and upload
```

The first upload needs an app record: App Store Connect → Apps → + → New App,
with the same bundle id. `pnpm testflight --no-upload` builds and signs without
uploading, and registers the bundle id so it shows in that form.

### EAS

Build with EAS: `eas build --profile development` (or `preview`, `production`).
Set `EXPO_PUBLIC_API_URL` for `preview` and `production` in `eas.json` first.

## Where things are

| Path | |
| --- | --- |
| `src/app/` | Screens (Expo Router): sign-in, conversation list, chat, details, new message, settings, agents. |
| `src/components/` | Bubbles, composer, tapback menu, effects, avatars, attachments. |
| `src/lib/` | API client with token refresh, realtime socket, message store, uploads, notifications. |
| `src/widgets/` | Widget data, the Android widget, and the bridge that hands data to the iOS widget. |
| `targets/widget/` | The iOS WidgetKit extension (Swift), built by `@bacons/apple-targets`. |
| `src/theme.ts` | Every color and size. |

## Before you ship to the App Store

Apple's App Review Guideline 5.2.5 says apps may not look confusingly similar
to Apple's own apps, and Apple's trademarks (such as "iMessage") can't be used
in the app or its listing. The defaults here follow the familiar system chat
look. Before you submit, give the app its own identity: the accent color, bubble
colors and shape all live in `src/theme.ts`, and the app icon in `assets/`.

App Review also needs a way in. Set `OTP_TEST_NUMBERS` on the server (for
example `+15005550006:424242`, as a secret) and give reviewers that number and code.
