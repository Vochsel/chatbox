import { TAPBACK_EMOJI, TAPBACKS, reactionEmoji } from "@chatbox/protocol";
import { BlurView } from "expo-blur";
import * as Clipboard from "expo-clipboard";
import { useState } from "react";
import { Modal, Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import Animated, { FadeIn, ZoomIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ChatMessage } from "../lib/chat";
import { EDIT_WINDOW_MS, UNSEND_WINDOW_MS } from "../lib/config";
import { useTheme } from "../theme";
import { Glass } from "./Glass";
import { Icon, type IconName } from "./Icon";
import { MessageBody, type MeasuredMessage } from "./MessageItem";

const MORE_EMOJI = ["🔥", "🎉", "🙏", "👀", "💯", "😢", "😮", "🤔", "✅", "🙌", "😍", "🤝", "👏", "💀", "🫡", "🚀"];

export type MenuAction = "reply" | "copy" | "edit" | "unsend" | "report";

const ROW = 44;

/** Long-press a message: tapbacks above it, actions below, everything else blurred. */
export function MessageMenu({
  target,
  meId,
  onClose,
  onReact,
  onAction,
}: {
  target: MeasuredMessage | null;
  meId?: string;
  onClose: () => void;
  onReact: (message: ChatMessage, type: string) => void;
  onAction: (message: ChatMessage, action: MenuAction) => void;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const [more, setMore] = useState(false);
  if (!target) return null;

  const { message } = target;
  const mine = message.sender.kind === "user" && message.sender.id === meId;
  const age = Date.now() - new Date(message.created_at).getTime();
  const mineReactions = new Set(
    message.reactions
      .filter((r) => r.actor.kind === "user" && r.actor.id === meId)
      .map((r) => (r.type === "emoji" ? (r.emoji ?? "") : r.type)),
  );

  const actions: { action: MenuAction; label: string; icon: IconName; destructive?: boolean }[] = [
    { action: "reply", label: "Reply", icon: "reply" },
  ];
  if (message.text) actions.push({ action: "copy", label: "Copy", icon: "copy" });
  if (mine && message.text && age < EDIT_WINDOW_MS) actions.push({ action: "edit", label: "Edit", icon: "edit" });
  if (mine && age < UNSEND_WINDOW_MS) actions.push({ action: "unsend", label: "Undo Send", icon: "undo" });
  if (!mine && !message.local) actions.push({ action: "report", label: "Report", icon: "report", destructive: true });

  const barHeight = more ? 178 : 54;
  const menuHeight = actions.length * ROW + 20 + (message.reactions.length ? 40 : 0);
  const maxBodyHeight = screenHeight - insets.top - insets.bottom - barHeight - menuHeight - 40;
  const bodyHeight = Math.min(target.height, maxBodyHeight);
  // Keep the bubble where it was, unless the bar or menu would fall off screen.
  let top = target.y;
  top = Math.max(top, insets.top + barHeight + 16);
  top = Math.min(top, screenHeight - insets.bottom - menuHeight - bodyHeight - 16);
  const side = mine ? { right: Math.max(8, screenWidth - (target.x + target.width)) } : { left: Math.max(8, target.x) };

  const react = (type: string) => {
    onReact(message, type);
    onClose();
  };
  const act = (action: MenuAction) => {
    if (action === "copy" && message.text) void Clipboard.setStringAsync(message.text);
    onClose();
    if (action === "copy") return;
    // iOS can't present a sheet while this menu's modal is still going away.
    if (action === "report" && Platform.OS === "ios") setTimeout(() => onAction(message, action), 400);
    else onAction(message, action);
  };

  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <Animated.View entering={FadeIn.duration(140)} style={StyleSheet.absoluteFill}>
        <BlurView
          intensity={35}
          tint={theme.dark ? "dark" : "light"}
          blurMethod="dimezisBlurViewSdk31Plus"
          style={StyleSheet.absoluteFill}
        >
          <Pressable style={[StyleSheet.absoluteFill, { backgroundColor: theme.dark ? "#0006" : "#FFFFFF33" }]} onPress={onClose} />
        </BlurView>
      </Animated.View>

      <Animated.View
        entering={ZoomIn.duration(180)}
        style={[styles.place, side, { top: top - barHeight - 10, transformOrigin: mine ? "bottom right" : "bottom left" }]}
      >
        <Glass style={[styles.bar, more && { width: 316 }]}>
          {more ? (
            <View style={styles.grid}>
              {MORE_EMOJI.map((emoji) => (
                <Pressable key={emoji} onPress={() => react(emoji)} style={[styles.tap, mineReactions.has(emoji) && { backgroundColor: theme.accent }]}>
                  <Text style={styles.tapEmoji}>{emoji}</Text>
                </Pressable>
              ))}
            </View>
          ) : (
            <>
              {TAPBACKS.map((t) => (
                <Pressable
                  key={t}
                  onPress={() => react(t)}
                  style={[styles.tap, mineReactions.has(t) && { backgroundColor: theme.accent }]}
                  accessibilityLabel={t}
                >
                  <Text style={styles.tapEmoji}>{TAPBACK_EMOJI[t]}</Text>
                </Pressable>
              ))}
              <Pressable onPress={() => setMore(true)} style={[styles.tap, { backgroundColor: theme.fill }]} accessibilityLabel="More reactions">
                <Icon name="emoji" size={21} color={theme.secondaryLabel} />
              </Pressable>
            </>
          )}
        </Glass>
      </Animated.View>

      <View style={[styles.body, side, { top, width: target.width, maxHeight: bodyHeight }]} pointerEvents="none">
        <MessageBody message={message} mine={mine} tail meId={meId} showReactions={false} />
      </View>

      <Animated.View
        entering={ZoomIn.duration(180)}
        style={[styles.place, side, { top: top + bodyHeight + 10, transformOrigin: mine ? "top right" : "top left" }]}
      >
        <Glass style={styles.menu}>
          {message.reactions.length > 0 ? (
            <Text style={[styles.reactedBy, { color: theme.secondaryLabel, borderBottomColor: theme.separator }]} numberOfLines={1}>
              {message.reactions.map(reactionEmoji).join(" ")}
            </Text>
          ) : null}
          {actions.map((a) => (
            <Pressable
              key={a.action}
              onPress={() => act(a.action)}
              style={({ pressed }) => [
                styles.menuItem,
                pressed && { backgroundColor: theme.fill },
              ]}
              accessibilityRole="menuitem"
            >
              <View style={styles.menuIcon}>
                <Icon name={a.icon} size={19} color={a.destructive ? theme.destructive : theme.label} />
              </View>
              <Text style={[styles.menuLabel, { color: a.destructive ? theme.destructive : theme.label }]}>{a.label}</Text>
            </Pressable>
          ))}
        </Glass>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  place: { position: "absolute" },
  bar: { flexDirection: "row", alignItems: "center", borderRadius: 27, padding: 6, gap: 2 },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 2, justifyContent: "center" },
  tap: { width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center" },
  tapEmoji: { fontSize: 24 },
  body: { position: "absolute" },
  menu: { width: 250, borderRadius: 30, paddingVertical: 10, overflow: "hidden" },
  reactedBy: { fontSize: 16, marginHorizontal: 20, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  menuItem: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 18, height: ROW },
  menuIcon: { width: 26, alignItems: "center" },
  menuLabel: { fontSize: 17 },
});
