import type { AgentTrigger } from "@chatbox/protocol";
import { Platform, StyleSheet, Text, TextInput, View } from "react-native";
import { useTheme } from "../theme";
import { Row, Section } from "./Grouped";

export type AgentFields = {
  name: string;
  handle: string;
  description: string;
  webhook_url: string;
  public: boolean;
  group_trigger: AgentTrigger;
};

function Field({
  label,
  value,
  onChange,
  placeholder,
  editable = true,
  multiline,
  keyboardType,
  prefix,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  editable?: boolean;
  multiline?: boolean;
  keyboardType?: "url" | "default";
  prefix?: string;
}) {
  const theme = useTheme();
  return (
    <View style={styles.field}>
      <Text style={[styles.label, { color: theme.label }]}>{label}</Text>
      <View style={styles.inputWrap}>
        {prefix ? <Text style={[styles.input, { color: theme.secondaryLabel, flex: 0 }]}>{prefix}</Text> : null}
        <TextInput
          value={value}
          onChangeText={onChange}
          placeholder={placeholder}
          placeholderTextColor={theme.tertiaryLabel}
          editable={editable}
          multiline={multiline}
          autoCapitalize={keyboardType === "url" || prefix ? "none" : "sentences"}
          autoCorrect={!(keyboardType === "url" || prefix)}
          keyboardType={keyboardType === "url" ? "url" : "default"}
          style={[styles.input, { color: editable ? theme.label : theme.secondaryLabel }]}
        />
      </View>
    </View>
  );
}

const TRIGGER_LABEL: Record<AgentTrigger, string> = { all: "Every message", mentions: "When @mentioned", none: "Nothing" };
const NEXT: Record<AgentTrigger, AgentTrigger> = { mentions: "all", all: "none", none: "mentions" };

export function AgentForm({
  value,
  onChange,
  handleEditable,
}: {
  value: AgentFields;
  onChange: (next: AgentFields) => void;
  handleEditable: boolean;
}) {
  const set = <K extends keyof AgentFields>(key: K) => (v: AgentFields[K]) => onChange({ ...value, [key]: v });
  return (
    <>
      <Section>
        <Field label="Name" value={value.name} onChange={set("name")} placeholder="Weather" />
        <Field
          label="Handle"
          value={value.handle}
          onChange={(v) => set("handle")(v.replace(/[^a-z0-9_-]/gi, "").toLowerCase())}
          placeholder="weather"
          prefix="@"
          editable={handleEditable}
        />
        <Field
          label="Description"
          value={value.description}
          onChange={set("description")}
          placeholder="What it does, shown to people"
          multiline
        />
      </Section>
      <Section
        header="Delivery"
        footer="Chatbox POSTs each message for this agent to the webhook, signed with the webhook secret. Reply inline or later through the API."
      >
        <Field
          label="Webhook"
          value={value.webhook_url}
          onChange={set("webhook_url")}
          placeholder="https://example.com/chatbox"
          keyboardType="url"
        />
      </Section>
      <Section
        header="Visibility"
        footer="In group chats, members can change what an agent hears for their conversation."
      >
        <Row label="Public" subtitle="Anyone can find and message it" toggle={value.public} onToggle={set("public")} />
        <Row
          label="Hears in groups"
          value={TRIGGER_LABEL[value.group_trigger]}
          onPress={() => set("group_trigger")(NEXT[value.group_trigger])}
          chevron
        />
      </Section>
    </>
  );
}

const styles = StyleSheet.create({
  field: { flexDirection: "row", alignItems: "flex-start", paddingHorizontal: 16, paddingVertical: 12, gap: 12 },
  label: { fontSize: 17, width: 100, paddingTop: Platform.OS === "web" ? 0 : 1 },
  inputWrap: { flex: 1, flexDirection: "row" },
  input: { flex: 1, fontSize: 17, padding: 0, ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {}) },
});
