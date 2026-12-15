import type { OwnedAgent } from "@chatbox/protocol";
import { router, Stack, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Avatar } from "../../components/Avatar";
import { Row, Section } from "../../components/Grouped";
import { Icon } from "../../components/Icon";
import { api } from "../../lib/api";
import { useTheme } from "../../theme";

export default function Agents() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [agents, setAgents] = useState<OwnedAgent[] | null>(null);

  useFocusEffect(
    useCallback(() => {
      void api.agents
        .mine()
        .then((r) => setAgents(r.agents))
        .catch(() => setAgents([]));
    }, []),
  );

  return (
    <ScrollView
      style={{ backgroundColor: theme.groupedBackground }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={Platform.OS === "android" ? { paddingBottom: insets.bottom + 8 } : undefined}
    >
      <Stack.Screen
        options={{
          headerRight: () => (
            <Pressable onPress={() => router.push("/agents/new")} hitSlop={10} accessibilityLabel="New agent">
              <Icon name="plus" size={22} color={Platform.OS === "ios" ? theme.label : theme.accent} />
            </Pressable>
          ),
        }}
      />
      {agents && agents.length === 0 ? (
        <View style={styles.empty}>
          <Avatar profile={{ kind: "agent" } as OwnedAgent} size={64} />
          <Text style={[styles.emptyTitle, { color: theme.label }]}>Build an Agent</Text>
          <Text style={[styles.emptyText, { color: theme.secondaryLabel }]}>
            An agent is a contact backed by your code. Chatbox sends its messages to your webhook, and your code
            replies through the API. Use the Eve or Pi adapters, or any HTTP server.
          </Text>
          <Pressable onPress={() => router.push("/agents/new")}>
            <Text style={[styles.emptyAction, { color: theme.accent }]}>Create Agent</Text>
          </Pressable>
        </View>
      ) : null}
      {agents?.length ? (
        <Section footer="Agents marked public can be found and messaged by anyone on Chatbox.">
          {agents.map((agent) => (
            <Row
              key={agent.id}
              left={<Avatar profile={agent} size={36} />}
              label={agent.name}
              subtitle={`@${agent.handle}${agent.webhook_url ? "" : " · no webhook yet"}`}
              value={agent.public ? "Public" : "Private"}
              chevron
              onPress={() => router.push({ pathname: "/agents/[id]", params: { id: agent.id } })}
            />
          ))}
        </Section>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  empty: { alignItems: "center", paddingTop: 60, paddingHorizontal: 36, gap: 10 },
  emptyTitle: { fontSize: 22, fontWeight: "700", marginTop: 8 },
  emptyText: { fontSize: 15, textAlign: "center", lineHeight: 21 },
  emptyAction: { fontSize: 17, marginTop: 8 },
});
