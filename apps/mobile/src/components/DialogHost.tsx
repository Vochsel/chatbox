import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn, Keyframe, SlideInDown } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { closeDialog, dialogStore, type DialogButton } from "../lib/dialogs";
import { useTheme } from "../theme";

const AlertIn = new Keyframe({
  0: { opacity: 0, transform: [{ scale: 1.12 }] },
  100: { opacity: 1, transform: [{ scale: 1 }] },
}).duration(220);

/**
 * Draws the alerts and action sheets from lib/dialogs where the system
 * can't: action sheets on Android, and everything on the web.
 */
export function DialogHost() {
  const dialog = dialogStore.use((s) => s);
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const panel = theme.dark ? "#2C2C2E" : "#F9F9F9F2";
  const pressed = theme.dark ? "#3A3A3C" : "#E5E5EA";

  const cancelButton: DialogButton | undefined =
    dialog?.kind === "sheet" ? { label: dialog.cancel } : dialog?.buttons.find((b) => b.style === "cancel");

  const buttonText = (b: DialogButton) => [
    styles.buttonText,
    { color: b.style === "destructive" ? theme.destructive : theme.accent },
    b.style === "cancel" && styles.bold,
  ];

  return (
    <Modal transparent visible={!!dialog} animationType="none" onRequestClose={() => closeDialog(cancelButton)}>
      {dialog && (
        <Animated.View entering={FadeIn.duration(150)} style={styles.backdrop}>
          <Pressable
            style={StyleSheet.absoluteFill}
            accessibilityLabel="Dismiss"
            onPress={() => dialog.kind === "sheet" && closeDialog(cancelButton)}
          />
          {dialog.kind === "sheet" ? (
            <Animated.View
              entering={SlideInDown.duration(260)}
              style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 8) }]}
            >
              <View style={[styles.group, { backgroundColor: panel }]}>
                {(dialog.title || dialog.message) && (
                  <View style={styles.header}>
                    {dialog.title && <Text style={[styles.sheetTitle, { color: theme.secondaryLabel }]}>{dialog.title}</Text>}
                    {dialog.message && (
                      <Text style={[styles.sheetMessage, { color: theme.secondaryLabel }]}>{dialog.message}</Text>
                    )}
                  </View>
                )}
                {dialog.options.map((option, i) => (
                  <Pressable
                    key={option.label}
                    accessibilityRole="button"
                    onPress={() => closeDialog(option)}
                    style={({ pressed: p }) => [
                      styles.sheetButton,
                      (i > 0 || dialog.title || dialog.message) && {
                        borderTopWidth: StyleSheet.hairlineWidth,
                        borderTopColor: theme.separator,
                      },
                      p && { backgroundColor: pressed },
                    ]}
                  >
                    <Text style={buttonText(option)}>{option.label}</Text>
                  </Pressable>
                ))}
              </View>
              <Pressable
                accessibilityRole="button"
                onPress={() => closeDialog(cancelButton)}
                style={({ pressed: p }) => [
                  styles.group,
                  styles.sheetButton,
                  styles.cancel,
                  { backgroundColor: p ? pressed : theme.dark ? "#2C2C2E" : "#FFFFFF" },
                ]}
              >
                <Text style={[styles.buttonText, styles.bold, { color: theme.accent }]}>{dialog.cancel}</Text>
              </Pressable>
            </Animated.View>
          ) : (
            <View style={styles.center} pointerEvents="box-none">
              <Animated.View entering={AlertIn} style={[styles.alert, { backgroundColor: panel }]} accessibilityRole="alert">
                <View style={styles.alertBody}>
                  <Text style={[styles.alertTitle, { color: theme.label }]}>{dialog.title}</Text>
                  {dialog.message && <Text style={[styles.alertMessage, { color: theme.label }]}>{dialog.message}</Text>}
                </View>
                <View style={[styles.alertButtons, dialog.buttons.length === 2 && styles.row]}>
                  {dialog.buttons.map((b, i) => (
                    <Pressable
                      key={b.label}
                      accessibilityRole="button"
                      onPress={() => closeDialog(b)}
                      style={({ pressed: p }) => [
                        styles.alertButton,
                        dialog.buttons.length === 2 && styles.half,
                        { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.separator },
                        dialog.buttons.length === 2 &&
                          i === 1 && { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: theme.separator },
                        p && { backgroundColor: pressed },
                      ]}
                    >
                      <Text style={[...buttonText(b), styles.alertButtonText]}>{b.label}</Text>
                    </Pressable>
                  ))}
                </View>
              </Animated.View>
            </View>
          )}
        </Animated.View>
      )}
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.35)" },
  sheet: { position: "absolute", left: 8, right: 8, bottom: 0, maxWidth: 520, alignSelf: "center", width: "100%" },
  group: { borderRadius: 14, overflow: "hidden" },
  header: { paddingHorizontal: 16, paddingVertical: 14, alignItems: "center", gap: 4 },
  sheetTitle: { fontSize: 13, fontWeight: "600", textAlign: "center" },
  sheetMessage: { fontSize: 13, textAlign: "center" },
  sheetButton: { height: 57, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 },
  cancel: { marginTop: 8 },
  buttonText: { fontSize: 20 },
  bold: { fontWeight: "600" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  alert: { width: 270, borderRadius: 14, overflow: "hidden" },
  alertBody: { paddingHorizontal: 16, paddingTop: 19, paddingBottom: 18, gap: 4, alignItems: "center" },
  alertTitle: { fontSize: 17, fontWeight: "600", textAlign: "center" },
  alertMessage: { fontSize: 13, textAlign: "center", lineHeight: 18 },
  alertButtons: {},
  row: { flexDirection: "row" },
  alertButton: { height: 44, alignItems: "center", justifyContent: "center", paddingHorizontal: 8 },
  half: { flex: 1 },
  alertButtonText: { fontSize: 17 },
});
