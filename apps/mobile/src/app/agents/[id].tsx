import type { AgentCredentials, OwnedAgent } from "@chatbox/protocol";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Alert, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { AgentForm, type AgentFields } from "../../components/AgentForm";
import { Avatar } from "../../components/Avatar";
import { CredentialsCard } from "../../components/Credentials";
import { Row, Section } from "../../components/Grouped";
import { api, ApiError } from "../../lib/api";
import { upsertConversation } from "../../lib/chat";
import { useTheme } from "../../theme";

function fieldsOf(agent: OwnedAgent): AgentFields {
  return {
    name: agent.name,
    handle: agent.handle,
    description: agent.description ?? "",
    webhook_url: agent.webhook_url ?? "",
    public: agent.public,
    group_trigger: agent.group_trigger,
  };
}

function confirm(title: string, message: string, action: string, run: () => void) {
  if (Platform.OS === "web") {
    if (globalThis.confirm?.(`${title}\n\n${message}`)) run();
    return;
  }
  Alert.alert(title, message, [
    { text: "Cancel", style: "cancel" },
    { text: action, style: "destructive", onPress: run },
  ]);
}

export default function AgentDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useTheme();
  const [agent, setAgent] = useState<OwnedAgent | null>(null);
  const [fields, setFields] = useState<AgentFields | null>(null);
  const [credentials, setCredentials] = useState<AgentCredentials | null>(null);
  const [test, setTest] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api.agents.mine().then(({ agents }) => {
      const found = agents.find((a) => a.id === id) ?? null;
      setAgent(found);
      if (found) setFields(fieldsOf(found));
    });
  }, [id]);

  if (!agent || !fields) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: theme.groupedBackground }}>
        <ActivityIndicator />
      </View>
    );
  }

  const dirty = JSON.stringify(fields) !== JSON.stringify(fieldsOf(agent));
  const fail = (e: unknown) => Alert.alert("Something went wrong", e instanceof ApiError ? e.message : String(e));

  const save = async () => {
    setBusy(true);
    try {
      const next = await api.agents.update(agent.id, {
        name: fields.name.trim(),
        description: fields.description.trim() || undefined,
        webhook_url: fields.webhook_url.trim() || null,
        public: fields.public,
        group_trigger: fields.group_trigger,
      });
      setAgent(next);
      setFields(fieldsOf(next));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const message = async () => {
    try {
      const conversation = await api.conversations.create({ participants: [{ agent_id: agent.id }] });
      upsertConversation(conversation);
      router.dismissTo("/");
      router.push({ pathname: "/chat/[id]", params: { id: conversation.id } });
    } catch (e) {
      fail(e);
    }
  };

  const sendTest = async () => {
    setTest("Sending…");
    try {
      const result = await api.agents.test(agent.id);
      setTest(
        result.ok
          ? `Webhook answered ${result.status} in ${result.duration_ms} ms.`
          : `Failed: ${result.error ?? `HTTP ${result.status}`}${result.body ? ` · ${result.body.slice(0, 120)}` : ""}`,
      );
    } catch (e) {
      setTest(e instanceof ApiError ? e.message : String(e));
    }
  };

  return (
    <ScrollView style={{ backgroundColor: theme.groupedBackground }} contentContainerStyle={{ paddingBottom: 48 }}>
      <Stack.Screen
        options={{
          title: agent.name,
          headerRight: () =>
            dirty ? (
              <Pressable onPress={() => void save()} disabled={busy} hitSlop={10}>
                <Text style={{ color: theme.accent, fontSize: 17, fontWeight: "600" }}>Save</Text>
              </Pressable>
            ) : null,
        }}
      />
      <View style={{ alignItems: "center", paddingTop: 16 }}>
        <Avatar profile={agent} size={80} />
      </View>
      <Section>
        <Row label={`Message @${agent.handle}`} icon="bubbles" onPress={() => void message()} />
      </Section>
      {credentials ? <CredentialsCard credentials={credentials} /> : null}
      <AgentForm value={fields} onChange={setFields} handleEditable={false} />
      <Section header="Developer" footer={test ?? "Send a ping event to the webhook and see what it answers."}>
        <Row label="Send Test Event" accent onPress={() => void sendTest()} disabled={!agent.webhook_url} />
        <Row
          label="Rotate API Key and Secret"
          accent
          onPress={() =>
            confirm("Rotate credentials?", "The current API key and webhook secret stop working at once.", "Rotate", () =>
              void api.agents.rotate(agent.id).then(setCredentials).catch(fail),
            )
          }
        />
      </Section>
      <Section>
        <Row
          label="Delete Agent"
          destructive
          onPress={() =>
            confirm("Delete this agent?", "It leaves every conversation and its API key stops working.", "Delete", () =>
              void api.agents
                .delete(agent.id)
                .then(() => router.back())
                .catch(fail),
            )
          }
        />
      </Section>
    </ScrollView>
  );
}
