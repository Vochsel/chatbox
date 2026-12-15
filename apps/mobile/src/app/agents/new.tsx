import type { AgentCredentials, OwnedAgent } from "@chatbox/protocol";
import { router, Stack } from "expo-router";
import { useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text } from "react-native";
import { AgentForm, type AgentFields } from "../../components/AgentForm";
import { CredentialsCard } from "../../components/Credentials";
import { Row, Section } from "../../components/Grouped";
import { api } from "../../lib/api";
import { useTheme } from "../../theme";
import { alertError } from "../../lib/dialogs";

export default function NewAgent() {
  const theme = useTheme();
  const [fields, setFields] = useState<AgentFields>({
    name: "",
    handle: "",
    description: "",
    webhook_url: "",
    public: false,
    group_trigger: "mentions",
  });
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<{ agent: OwnedAgent; credentials: AgentCredentials } | null>(null);
  const valid = fields.name.trim().length > 0 && fields.handle.length >= 2;

  const create = async () => {
    setBusy(true);
    try {
      setCreated(
        await api.agents.create({
          name: fields.name.trim(),
          handle: fields.handle,
          description: fields.description.trim() || undefined,
          webhook_url: fields.webhook_url.trim() || null,
          public: fields.public,
          group_trigger: fields.group_trigger,
        }),
      );
    } catch (e) {
      alertError("Couldn't create the agent", e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView
      style={{ backgroundColor: theme.groupedBackground }}
      contentContainerStyle={{ paddingBottom: 48 }}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
    >
      <Stack.Screen
        options={{
          title: created ? "Agent Created" : "New Agent",
          headerLeft: () =>
            created ? null : (
              <Pressable onPress={() => router.back()} hitSlop={10}>
                <Text style={[styles.action, { color: Platform.OS === "ios" ? theme.label : theme.accent }]}>Cancel</Text>
              </Pressable>
            ),
          headerRight: () =>
            created ? (
              <Pressable onPress={() => router.back()} hitSlop={10}>
                <Text style={[styles.action, { color: theme.accent, fontWeight: "600" }]}>Done</Text>
              </Pressable>
            ) : (
              <Pressable onPress={() => void create()} disabled={!valid || busy} hitSlop={10}>
                <Text style={[styles.action, { color: theme.accent, fontWeight: "600", opacity: valid && !busy ? 1 : 0.4 }]}>
                  Create
                </Text>
              </Pressable>
            ),
        }}
      />
      {created ? (
        <>
          <CredentialsCard credentials={created.credentials} />
          <Section>
            <Row
              label={`Message @${created.agent.handle}`}
              accent
              onPress={() => {
                router.back();
                router.push({ pathname: "/agents/[id]", params: { id: created.agent.id } });
              }}
            />
          </Section>
        </>
      ) : (
        <AgentForm value={fields} onChange={setFields} handleEditable />
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  // Room inside the glass capsule iOS puts around header buttons.
  action: { fontSize: 17, paddingHorizontal: Platform.OS === "ios" ? 6 : 0 },
});
