import type { Conversation, Profile } from "@chatbox/protocol";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { StyleSheet, Text, View } from "react-native";
import { displayName, initials, others } from "../lib/format";
import { useTheme } from "../theme";
import { Icon } from "./Icon";

/** A round photo, or initials on gray for people and a sparkle on violet for agents. */
export function Avatar({ profile, size = 40, uri }: { profile?: Profile | null; size?: number; uri?: string | null }) {
  const theme = useTheme();
  const photo = uri ?? profile?.avatar_url;
  const isAgent = profile?.kind === "agent";
  const circle = { width: size, height: size, borderRadius: size / 2 };
  if (photo) {
    return <Image source={{ uri: photo }} style={[circle, { backgroundColor: theme.fill }]} contentFit="cover" transition={150} />;
  }
  // Initials only from a real name, never from a phone number.
  const letters = profile?.kind === "user" && profile.name ? initials(displayName(profile)) : "";
  const showLetters = !isAgent && letters.length > 0;
  return (
    <LinearGradient
      colors={isAgent ? [theme.agentTop, theme.agentBottom] : [theme.avatarTop, theme.avatarBottom]}
      style={[circle, styles.center]}
    >
      {isAgent ? (
        <Icon name="agent" size={size * 0.46} color="#FFFFFF" weight="semibold" />
      ) : showLetters ? (
        <Text style={[styles.letters, { fontSize: size * 0.4 }]} allowFontScaling={false}>
          {letters}
        </Text>
      ) : (
        <Icon name="person" size={size * 0.52} color="#FFFFFFE6" />
      )}
    </LinearGradient>
  );
}

/** A conversation's picture: its photo, the other person, or a cluster of members for a group. */
export function ConversationAvatar({
  conversation,
  meId,
  size = 52,
}: {
  conversation: Conversation;
  meId?: string;
  size?: number;
}) {
  const theme = useTheme();
  const rest = others(conversation, meId);
  if (conversation.photo_url) return <Avatar uri={conversation.photo_url} size={size} />;
  if (conversation.type === "direct" || rest.length <= 1) return <Avatar profile={rest[0]?.profile} size={size} />;
  const small = size * 0.62;
  const ring = { borderWidth: 1.5, borderColor: theme.background, borderRadius: small };
  return (
    <View style={{ width: size, height: size }}>
      <View style={[styles.cluster, { top: 0, right: 0 }, ring]}>
        <Avatar profile={rest[1]?.profile} size={small} />
      </View>
      <View style={[styles.cluster, { bottom: 0, left: 0 }, ring]}>
        <Avatar profile={rest[0]?.profile} size={small} />
      </View>
      {rest.length > 2 && size >= 40 ? (
        <View
          style={[
            styles.more,
            { backgroundColor: theme.secondaryFill, borderColor: theme.background, right: -2, bottom: -2 },
          ]}
        >
          <Text style={[styles.moreText, { color: theme.secondaryLabel }]}>+{rest.length - 2}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: "center", justifyContent: "center" },
  letters: { color: "#FFFFFF", fontWeight: "600", letterSpacing: 0.3 },
  cluster: { position: "absolute" },
  more: {
    position: "absolute",
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    paddingHorizontal: 4,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
  },
  moreText: { fontSize: 10, fontWeight: "700" },
});
