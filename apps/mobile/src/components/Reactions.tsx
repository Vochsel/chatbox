import { reactionEmoji, type Reaction } from "@chatbox/protocol";
import { StyleSheet, Text, View } from "react-native";
import { useTheme } from "../theme";

/** Tapback badges stacked on the top corner of a bubble. */
export function ReactionBadges({ reactions, mine, meId }: { reactions: Reaction[]; mine: boolean; meId?: string }) {
  const theme = useTheme();
  if (reactions.length === 0) return null;
  const groups = new Map<string, { emoji: string; count: number; mineToo: boolean }>();
  for (const r of reactions) {
    const emoji = reactionEmoji(r);
    const group = groups.get(emoji) ?? { emoji, count: 0, mineToo: false };
    group.count += 1;
    if (r.actor.kind === "user" && r.actor.id === meId) group.mineToo = true;
    groups.set(emoji, group);
  }
  const shown = [...groups.values()].slice(0, 3);
  return (
    <View style={[styles.wrap, mine ? styles.left : styles.right]} pointerEvents="none">
      {[styles.dot, styles.speck].map((style, i) => (
        <View
          key={i}
          style={[
            style,
            mine ? { left: i ? 25 : 18 } : { right: i ? 25 : 18 },
            { backgroundColor: shown[0]!.mineToo ? theme.accent : theme.receivedBubble, borderColor: theme.background },
          ]}
        />
      ))}
      {shown.map((g, i) => (
        <View
          key={g.emoji}
          style={[
            styles.badge,
            {
              backgroundColor: g.mineToo ? theme.accent : theme.receivedBubble,
              borderColor: theme.background,
              marginLeft: i === 0 ? 0 : -12,
              zIndex: 10 - i,
            },
          ]}
        >
          <Text style={styles.emoji} allowFontScaling={false}>
            {g.emoji}
          </Text>
          {g.count > 1 ? <Text style={[styles.count, { color: g.mineToo ? "#FFF" : theme.label }]}>{g.count}</Text> : null}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", top: -24, flexDirection: "row", zIndex: 5 },
  left: { left: -20 },
  right: { right: -20 },
  badge: {
    minWidth: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 2,
    paddingHorizontal: 5,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  dot: { position: "absolute", top: 23, width: 10, height: 10, borderRadius: 5, borderWidth: 1 },
  speck: { position: "absolute", top: 32, width: 5, height: 5, borderRadius: 3, borderWidth: 0.5 },
  emoji: { fontSize: 15 },
  count: { fontSize: 11, fontWeight: "700", marginLeft: 1 },
});
