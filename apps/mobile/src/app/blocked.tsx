import type { Profile } from "@chatbox/protocol";
import { Stack } from "expo-router";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { Avatar } from "../components/Avatar";
import { alertError } from "../lib/dialogs";
import { displayName, formatPhone } from "../lib/format";
import { safety, unblock } from "../lib/safety";
import { useTheme } from "../theme";

/** Everyone you've blocked, with a way to unblock them. */
export default function Blocked() {
  const theme = useTheme();
  const blocked = safety.use((s) => s.blocked);
  const loaded = safety.use((s) => s.loaded);

  const row = ({ item }: { item: Profile }) => (
    <View style={[styles.row, { backgroundColor: theme.cell }]}>
      <Avatar profile={item} size={40} />
      <View style={styles.text}>
        <Text style={[styles.name, { color: theme.label }]} numberOfLines={1}>
          {displayName(item)}
        </Text>
        <Text style={[styles.detail, { color: theme.secondaryLabel }]} numberOfLines={1}>
          {item.kind === "agent" ? `@${item.handle}` : formatPhone(item.phone)}
        </Text>
      </View>
      <Pressable
        onPress={() => void unblock(item).catch((e) => alertError("Couldn't unblock", e))}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={`Unblock ${displayName(item)}`}
      >
        <Text style={[styles.unblock, { color: theme.accent }]}>Unblock</Text>
      </Pressable>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: theme.groupedBackground }}>
      <Stack.Screen options={{ title: "Blocked" }} />
      <FlatList
        data={blocked}
        keyExtractor={(p) => `${p.kind}:${p.id}`}
        renderItem={row}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.content}
        ItemSeparatorComponent={() => (
          <View style={{ backgroundColor: theme.cell }}>
            <View style={[styles.separator, { backgroundColor: theme.separator }]} />
          </View>
        )}
        ListEmptyComponent={
          loaded ? (
            <Text style={[styles.empty, { color: theme.secondaryLabel }]}>
              No one is blocked. To block someone, open their conversation's details, or long-press one of their
              messages and choose Report.
            </Text>
          ) : undefined
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  content: { paddingTop: 20, paddingBottom: 48 },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 10, marginHorizontal: 16 },
  text: { flex: 1 },
  name: { fontSize: 17 },
  detail: { fontSize: 13, marginTop: 1 },
  unblock: { fontSize: 17 },
  separator: { height: StyleSheet.hairlineWidth, marginLeft: 68, marginRight: 16 },
  empty: { fontSize: 15, textAlign: "center", paddingHorizontal: 32, paddingTop: 40, lineHeight: 21 },
});
