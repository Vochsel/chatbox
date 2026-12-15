import type { Conversation } from "@chatbox/protocol";
import { LinearGradient } from "expo-linear-gradient";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "../theme";
import { ConversationAvatar } from "./Avatar";
import { Glass, GlassButton } from "./Glass";
import { Icon } from "./Icon";

const AVATAR = 52;
/** How far below the status bar the header reaches. */
export const CHAT_HEADER = 80;

/**
 * The chat's header on iOS: no bar, just a back button, the picture and the name floating over
 * the messages. Messages fade out as they pass under it.
 */
export function ChatHeader({
  conversation,
  meId,
  title,
  unread,
  onBack,
  onDetails,
}: {
  conversation?: Conversation;
  meId?: string;
  title: string;
  /** Unread messages in other conversations, counted on the back button. */
  unread: number;
  onBack: () => void;
  onDetails: () => void;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.header, { height: insets.top + CHAT_HEADER }]} pointerEvents="box-none">
      <LinearGradient
        pointerEvents="none"
        colors={[theme.background, `${theme.background}F2`, `${theme.background}B3`, `${theme.background}00`]}
        locations={[0, 0.45, 0.75, 1]}
        style={[StyleSheet.absoluteFill, { bottom: -14 }]}
      />
      <GlassButton
        icon="chevronLeft"
        iconSize={21}
        label={unread ? `Back, ${unread} unread` : "Back"}
        onPress={onBack}
        style={[styles.back, { top: insets.top }]}
      >
        {unread ? <Text style={[styles.unread, { color: theme.label }]}>{unread > 99 ? "99+" : unread}</Text> : null}
      </GlassButton>
      {conversation ? (
        <Pressable
          onPress={onDetails}
          style={[styles.who, { top: insets.top - 4 }]}
          accessibilityRole="button"
          accessibilityLabel={`${title}, details`}
        >
          <ConversationAvatar conversation={conversation} meId={meId} size={AVATAR} />
          <Glass interactive style={styles.name}>
            <Text style={[styles.nameText, { color: theme.label }]} numberOfLines={1}>
              {title}
            </Text>
            <Icon name="chevronRight" size={9} color={theme.secondaryLabel} weight="semibold" />
          </Glass>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  header: { position: "absolute", top: 0, left: 0, right: 0, zIndex: 10 },
  back: { position: "absolute", left: 20 },
  unread: { fontSize: 17, fontWeight: "500", marginLeft: 4, marginRight: 12 },
  who: { position: "absolute", alignSelf: "center", alignItems: "center", maxWidth: 230 },
  name: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    height: 26,
    borderRadius: 13,
    paddingLeft: 11,
    paddingRight: 8,
    marginTop: -5,
  },
  nameText: { fontSize: 13, fontWeight: "500", flexShrink: 1 },
});
