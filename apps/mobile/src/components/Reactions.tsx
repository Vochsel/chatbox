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
  wrap: { position: "absolute", top: -18, flexDirection: "row", zIndex: 5 },
  left: { left: -14 },
  right: { right: -14 },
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
  emoji: { fontSize: 15 },
  count: { fontSize: 11, fontWeight: "700", marginLeft: 1 },
});
