import type { MessageEffect } from "@chatbox/protocol";
import { BlurView } from "expo-blur";
import { useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../theme";
import { Bubble } from "./Bubble";
import { BUBBLE_EFFECTS, isScreenEffect, SCREEN_EFFECTS, ScreenEffect, useBubbleEffect } from "./Effects";
import { GlassButton } from "./Glass";
import { Icon } from "./Icon";
import { MessageText } from "./MessageText";

/** The message as it will arrive, playing the picked bubble effect. */
function Preview({ text, effect }: { text: string; effect?: MessageEffect }) {
  const theme = useTheme();
  const style = useBubbleEffect(effect, true, () => {});
  return (
    <Animated.View style={[styles.preview, style]}>
      <Bubble color={theme.sentBubble} mine tail>
        <MessageText text={text} color={theme.sentText} />
      </Bubble>
    </Animated.View>
  );
}

/** Hold the send button: try effects on your message, then send it with the one you like. */
export function EffectPicker({
  visible,
  onClose,
  onPick,
  preview,
}: {
  visible: boolean;
  onClose: () => void;
  onPick: (effect: MessageEffect) => void;
  preview: string;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<"bubble" | "screen">("bubble");
  const [picked, setPicked] = useState<MessageEffect | null>(null);
  const [plays, setPlays] = useState(0);
  const text = preview.trim() || "Attachment";

  const close = () => {
    setPicked(null);
    onClose();
  };
  const send = (effect: MessageEffect) => {
    setPicked(null);
    onPick(effect);
  };

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={close} statusBarTranslucent>
      <Animated.View entering={FadeIn.duration(180)} style={StyleSheet.absoluteFill}>
        <BlurView
          intensity={60}
          tint={theme.dark ? "dark" : "light"}
          blurMethod="dimezisBlurViewSdk31Plus"
          style={[StyleSheet.absoluteFill, { backgroundColor: theme.dark ? "#00000080" : "#FFFFFF99" }]}
        />
        <View style={[styles.top, { paddingTop: insets.top + 12 }]}>
          <Text style={[styles.title, { color: theme.label }]}>Send with effect</Text>
          <View style={[styles.tabs, { backgroundColor: theme.fill }]}>
            {(["bubble", "screen"] as const).map((t) => (
              <Pressable
                key={t}
                onPress={() => {
                  setTab(t);
                  setPicked(null);
                }}
                style={[styles.tab, tab === t && { backgroundColor: theme.dark ? "#636366" : "#FFFFFF" }]}
                accessibilityRole="tab"
                accessibilityState={{ selected: tab === t }}
              >
                <Text style={[styles.tabText, { color: theme.label }]}>{t === "bubble" ? "Bubble" : "Screen"}</Text>
              </Pressable>
            ))}
          </View>
        </View>

        <View style={[styles.bottom, { paddingBottom: insets.bottom + 8 }]}>
          {(tab === "bubble" ? BUBBLE_EFFECTS : SCREEN_EFFECTS).map(({ effect, label }) => {
            const on = picked === effect;
            return (
              <Pressable
                key={effect}
                // The first tap plays it, the next one sends it.
                onPress={() => {
                  if (on) return send(effect);
                  setPicked(effect);
                  setPlays((n) => n + 1);
                }}
                style={styles.choice}
                accessibilityRole="button"
                accessibilityLabel={on ? `Send with ${label}` : label}
              >
                <Text style={[styles.choiceText, { color: on ? theme.label : theme.secondaryLabel }]}>{label}</Text>
                <View style={styles.dotColumn}>
                  {on ? (
                    <View style={[styles.send, { backgroundColor: theme.accent }]}>
                      <Icon name="send" size={17} color="#FFFFFF" weight="bold" />
                    </View>
                  ) : (
                    <View style={[styles.dot, { backgroundColor: theme.secondaryLabel }]} />
                  )}
                </View>
              </Pressable>
            );
          })}
          <Preview key={`${picked}:${plays}`} text={text} effect={picked && !isScreenEffect(picked) ? picked : undefined} />
          <GlassButton icon="close" iconSize={17} label="Cancel" onPress={close} style={styles.cancel} />
        </View>
        {picked && isScreenEffect(picked) ? (
          <View style={StyleSheet.absoluteFill} pointerEvents="none">
            <ScreenEffect key={plays} effect={picked} text={text} onDone={() => {}} />
          </View>
        ) : null}
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  top: { alignItems: "center", gap: 14 },
  title: { fontSize: 17, fontWeight: "600" },
  tabs: { flexDirection: "row", borderRadius: 18, padding: 3 },
  tab: { width: 110, alignItems: "center", paddingVertical: 6, borderRadius: 15 },
  tabText: { fontSize: 14, fontWeight: "600" },
  bottom: { flex: 1, justifyContent: "flex-end", alignItems: "flex-end", paddingHorizontal: 18 },
  choice: { flexDirection: "row", alignItems: "center", gap: 12, height: 46 },
  choiceText: { fontSize: 17, fontWeight: "500" },
  dotColumn: { width: 36, alignItems: "center" },
  dot: { width: 12, height: 12, borderRadius: 6 },
  send: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center" },
  preview: { maxWidth: "78%", marginTop: 14, marginBottom: 18, marginRight: 4 },
  cancel: { alignSelf: "flex-end" },
});
