import type { Conversation } from "@chatbox/protocol";
import { memo, useRef } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import ReanimatedSwipeable, { type SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";
import { conversationTitle, listTimestamp, messagePreview } from "../lib/format";
import { metrics, useTheme } from "../theme";
import { ConversationAvatar } from "./Avatar";
import { Icon, type IconName } from "./Icon";
import { Dots } from "./TypingDots";

/** The one row swiped open. Opening another, scrolling or tapping elsewhere closes it. */
let openRow: SwipeableMethods | null = null;
export function closeOpenRow(): boolean {
  if (!openRow) return false;
  openRow.close();
  openRow = null;
  return true;
}

function Action({
  icon,
  label,
  color,
  onPress,
}: {
  icon: IconName;
  label: string;
  color: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.action, { backgroundColor: color, opacity: pressed ? 0.7 : 1 }]}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <Icon name={icon} size={22} color="#FFFFFF" weight="medium" />
    </Pressable>
  );
}

function Row({
  conversation,
  meId,
  typing,
  selected,
  onPress,
  onPin,
  onMute,
  onDelete,
}: {
  conversation: Conversation;
  meId?: string;
  typing: boolean;
  /** While selecting: ticked or not. Undefined the rest of the time. */
  selected?: boolean;
  onPress: (id: string) => void;
  onPin: (c: Conversation) => void;
  onMute: (c: Conversation) => void;
  onDelete: (c: Conversation) => void;
}) {
  const theme = useTheme();
  const swipe = useRef<SwipeableMethods>(null);
  const unread = conversation.unread_count > 0;
  const muted = !!conversation.settings.muted_until && conversation.settings.muted_until > new Date().toISOString();
  const title = conversationTitle(conversation, meId);
  const preview = messagePreview(conversation.last_message, conversation, meId);
  const close = (fn: () => void) => () => {
    swipe.current?.close();
    fn();
  };
  const when = listTimestamp(conversation.last_message?.created_at ?? conversation.updated_at);
  // VoiceOver and TalkBack read the row as one item, with the swipe actions as actions.
  const spoken = [
    title,
    unread ? `${conversation.unread_count} unread` : null,
    muted ? "alerts hidden" : null,
    typing ? "typing" : preview,
    when,
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <ReanimatedSwipeable
      ref={swipe}
      enabled={selected === undefined}
      friction={1.6}
      overshootRight={false}
      overshootLeft={false}
      onSwipeableWillOpen={() => {
        if (openRow !== swipe.current) closeOpenRow();
        openRow = swipe.current;
      }}
      onSwipeableClose={() => {
        if (openRow === swipe.current) openRow = null;
      }}
      renderLeftActions={() => (
        <View style={styles.actions}>
          <Action
            icon={conversation.settings.pinned ? "unpin" : "pin"}
            label={conversation.settings.pinned ? "Unpin" : "Pin"}
            color={theme.pin}
            onPress={close(() => onPin(conversation))}
          />
        </View>
      )}
      renderRightActions={() => (
        <View style={styles.actions}>
          <Action
            icon={muted ? "bell" : "muted"}
            label={muted ? "Show Alerts" : "Hide Alerts"}
            color={theme.mute}
            onPress={close(() => onMute(conversation))}
          />
          <Action icon="trash" label="Delete" color={theme.destructive} onPress={close(() => onDelete(conversation))} />
        </View>
      )}
    >
      <Pressable
        onPress={() => closeOpenRow() || onPress(conversation.id)}
        style={({ pressed }) => [styles.row, { backgroundColor: pressed ? theme.cellPressed : theme.background }]}
        accessibilityRole={selected === undefined ? "button" : "checkbox"}
        accessibilityState={selected === undefined ? undefined : { checked: selected }}
        accessibilityLabel={spoken}
        accessibilityActions={[
          { name: "pin", label: conversation.settings.pinned ? "Unpin" : "Pin" },
          { name: "mute", label: muted ? "Show Alerts" : "Hide Alerts" },
          { name: "delete", label: "Delete" },
        ]}
        onAccessibilityAction={({ nativeEvent }) => {
          if (nativeEvent.actionName === "pin") onPin(conversation);
          if (nativeEvent.actionName === "mute") onMute(conversation);
          if (nativeEvent.actionName === "delete") onDelete(conversation);
        }}
      >
        <View style={[styles.dotColumn, selected !== undefined && styles.checkColumn]}>
          {selected !== undefined ? (
            <Icon name={selected ? "checkCircle" : "circle"} size={24} color={selected ? theme.accent : theme.tertiaryLabel} />
          ) : unread ? (
            muted ? (
              <Icon name="muted" size={10} color={theme.accent} />
            ) : (
              <View style={[styles.unreadDot, { backgroundColor: theme.accent }]} />
            )
          ) : null}
        </View>
        <ConversationAvatar conversation={conversation} meId={meId} size={metrics.listAvatar} />
        <View style={[styles.text, { borderBottomColor: theme.separator }]}>
          <View style={styles.topLine}>
            <Text style={[styles.title, { color: theme.label }]} numberOfLines={1}>
              {title}
            </Text>
            <Text style={[styles.time, { color: theme.secondaryLabel }]}>
              {when}
            </Text>
            <Icon name="chevronRight" size={12} color={theme.tertiaryLabel} weight="semibold" />
          </View>
          <View style={styles.bottomLine}>
            {typing ? (
              <View style={[styles.typing, { backgroundColor: theme.receivedBubble }]}>
                <Dots />
              </View>
            ) : (
              <Text style={[styles.preview, { color: theme.secondaryLabel }]} numberOfLines={2}>
                {preview || " "}
              </Text>
            )}
            {muted && !unread ? <Icon name="muted" size={13} color={theme.tertiaryLabel} style={styles.muteIcon} /> : null}
          </View>
        </View>
      </Pressable>
    </ReanimatedSwipeable>
  );
}

export const ConversationRow = memo(Row);

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", paddingRight: 16, height: 80 },
  dotColumn: { width: 22, alignItems: "center", justifyContent: "center" },
  checkColumn: { width: 50 },
  unreadDot: { width: 10, height: 10, borderRadius: 5 },
  text: {
    flex: 1,
    marginLeft: 12,
    height: "100%",
    justifyContent: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingRight: 0,
  },
  topLine: { flexDirection: "row", alignItems: "center", gap: 6 },
  title: { flex: 1, fontSize: 17, fontWeight: "600", letterSpacing: -0.4 },
  time: { fontSize: 15 },
  bottomLine: { flexDirection: "row", alignItems: "flex-start", marginTop: 2, minHeight: 38 },
  preview: { flex: 1, fontSize: 15, lineHeight: 19, letterSpacing: -0.2 },
  typing: { borderRadius: 12, paddingHorizontal: 6, paddingVertical: 3, marginTop: 2 },
  muteIcon: { marginLeft: 6, marginTop: 3 },
  actions: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12 },
  action: { width: 60, height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center" },
});
