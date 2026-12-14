import { ActionSheetIOS, Alert, Linking, Platform } from "react-native";
import { createStore } from "./store";

/**
 * Alerts, confirmations and action sheets that work everywhere.
 *
 * iOS uses the system alert and action sheet. Android uses the system alert,
 * which shows at most three buttons, so its action sheets (and every dialog on
 * the web, where `Alert` does nothing) are drawn by <DialogHost />.
 */

export type DialogButton = { label: string; style?: "default" | "cancel" | "destructive"; onPress?: () => void };

export type Dialog =
  | { kind: "alert"; title: string; message?: string; buttons: DialogButton[] }
  | { kind: "sheet"; title?: string; message?: string; options: DialogButton[]; cancel: string };

export const dialogStore = createStore<Dialog | null>(null);

export function closeDialog(button?: DialogButton) {
  dialogStore.set(null);
  // Let the dialog close before running what was chosen, as the system does.
  if (button?.onPress) setTimeout(button.onPress, 50);
}

/** An alert with an OK button, or the buttons given. */
export function alert(title: string, message?: string, buttons: DialogButton[] = [{ label: "OK" }]) {
  if (Platform.OS !== "web") {
    Alert.alert(
      title,
      message,
      buttons.map((b) => ({ text: b.label, style: b.style, onPress: b.onPress })),
    );
    return;
  }
  dialogStore.set({ kind: "alert", title, message, buttons });
}

/** Shows an error the way the app's alerts do: what failed, then why. */
export function alertError(title: string, error: unknown) {
  alert(title, error instanceof Error ? error.message : String(error));
}

/** A permission was turned off: explain, and offer to open the app's settings. */
export function permissionOff(title: string, message: string) {
  alert(title, message, [
    { label: "Not Now", style: "cancel" },
    { label: "Open Settings", onPress: () => void Linking.openSettings().catch(() => {}) },
  ]);
}

/** "Delete Conversation?" with Cancel and a red action. */
export function confirm(title: string, message: string, action: string, run: () => void) {
  alert(title, message, [
    { label: "Cancel", style: "cancel" },
    { label: action, style: "destructive", onPress: run },
  ]);
}

/** A list of choices from the bottom of the screen, with Cancel. */
export function actionSheet(options: {
  title?: string;
  message?: string;
  options: DialogButton[];
  cancel?: string;
}) {
  const cancel = options.cancel ?? "Cancel";
  if (Platform.OS === "ios") {
    const labels = options.options.map((o) => o.label);
    const destructive = options.options.flatMap((o, i) => (o.style === "destructive" ? [i] : []));
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: options.title,
        message: options.message,
        options: [...labels, cancel],
        cancelButtonIndex: labels.length,
        destructiveButtonIndex: destructive,
      },
      (index) => options.options[index]?.onPress?.(),
    );
    return;
  }
  dialogStore.set({ kind: "sheet", title: options.title, message: options.message, options: options.options, cancel });
}
