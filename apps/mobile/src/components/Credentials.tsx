import type { AgentCredentials } from "@chatbox/protocol";
import * as Clipboard from "expo-clipboard";
import { useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { useTheme } from "../theme";
import { Section } from "./Grouped";
import { Icon } from "./Icon";

function Secret({ label, value }: { label: string; value: string }) {
  const theme = useTheme();
  const [copied, setCopied] = useState(false);
  return (
    <Pressable
      onPress={() => {
        void Clipboard.setStringAsync(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      style={styles.secret}
    >
      <View style={{ flex: 1 }}>
        <Text style={[styles.label, { color: theme.secondaryLabel }]}>{label}</Text>
        <Text style={[styles.value, { color: theme.label }]} selectable>
          {value}
        </Text>
      </View>
      <Icon name={copied ? "check" : "copy"} size={18} color={theme.accent} />
    </Pressable>
  );
}

/** The API key and webhook secret, shown once after creating or rotating. */
export function CredentialsCard({ credentials }: { credentials: AgentCredentials }) {
  return (
    <Section
      header="Credentials"
      footer="Copy these now: they won't be shown again. Use the API key to send messages as this agent, and the secret to check that webhooks came from Chatbox."
    >
      <Secret label="API key" value={credentials.api_key} />
      <Secret label="Webhook secret" value={credentials.webhook_secret} />
    </Section>
  );
}

const styles = StyleSheet.create({
  secret: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 10 },
  label: { fontSize: 12, marginBottom: 2 },
  value: { fontSize: 14, fontFamily: Platform.select({ ios: "Menlo", default: "monospace" }) },
});
