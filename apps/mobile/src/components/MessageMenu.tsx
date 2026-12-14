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
import { Icon, type IconName } from "./Icon";
import { MessageBody, type MeasuredMessage } from "./MessageItem";

const MORE_EMOJI = ["🔥", "🎉", "🙏", "👀", "💯", "😢", "😮", "🤔", "✅", "🙌", "😍", "🤝", "👏", "💀", "🫡", "🚀"];

export type MenuAction = "reply" | "copy" | "edit" | "unsend" | "report";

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
  if (!mine && !message.local) actions.push({ action: "report", label: "Report", icon: "warning", destructive: true });

  const barHeight = more ? 170 : 52;
  const menuHeight = actions.length * 46;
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
        style={[styles.bar, side, { top: top - barHeight - 10, backgroundColor: theme.cell, width: more ? 300 : undefined }]}
      >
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
              <Icon name="emoji" size={20} color={theme.secondaryLabel} />
            </Pressable>
          </>
        )}
      </Animated.View>

      <View style={[styles.body, side, { top, maxHeight: bodyHeight, maxWidth: screenWidth * 0.8 }]} pointerEvents="none">
        <MessageBody message={message} mine={mine} tail={false} meId={meId} showReactions={false} />
      </View>

      <Animated.View
        entering={ZoomIn.duration(180)}
        style={[styles.menu, side, { top: top + bodyHeight + 10, backgroundColor: theme.cell }]}
      >
        {message.reactions.length > 0 ? (
          <Text style={[styles.reactedBy, { color: theme.secondaryLabel, borderBottomColor: theme.separator }]} numberOfLines={1}>
            {message.reactions.map(reactionEmoji).join(" ")}
          </Text>
        ) : null}
        {actions.map((a, i) => (
          <Pressable
            key={a.action}
            onPress={() => act(a.action)}
            style={({ pressed }) => [
              styles.menuItem,
              i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.separator },
              pressed && { backgroundColor: theme.cellPressed },
            ]}
          >
            <Text style={[styles.menuLabel, { color: a.destructive ? theme.destructive : theme.label }]}>{a.label}</Text>
            <Icon name={a.icon} size={18} color={theme.label} />
          </Pressable>
        ))}
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: "absolute",
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 26,
    padding: 5,
    gap: 2,
    shadowColor: "#000",
    shadowOpacity: 0.16,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: 2, justifyContent: "center" },
  tap: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  tapEmoji: { fontSize: 24 },
  body: { position: "absolute", overflow: "hidden" },
  menu: {
    position: "absolute",
    width: 240,
    borderRadius: 14,
    overflow: "hidden",
    shadowColor: "#000",
    shadowOpacity: 0.16,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
  reactedBy: { fontSize: 15, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  menuItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    height: 46,
  },
  menuLabel: { fontSize: 17 },
});
