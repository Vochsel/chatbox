import type { Agent, ParticipantInput, Profile } from "@chatbox/protocol";
import * as Contacts from "expo-contacts/legacy";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { parsePhoneNumberFromString } from "libphonenumber-js/min";
import { useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { KeyboardAwareScrollView, KeyboardStickyView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Avatar } from "../components/Avatar";
import { Composer } from "../components/Composer";
import { Icon } from "../components/Icon";
import { api } from "../lib/api";
import { chat, send, upsertConversation, type Draft } from "../lib/chat";
import { displayName, formatPhone } from "../lib/format";
import { useMe } from "../lib/session";
import { useTheme } from "../theme";
import { alertError } from "../lib/dialogs";

type Recipient = { key: string; label: string; input: ParticipantInput; profile?: Profile; detail?: string };

type DeviceContact = { name: string; phone: string; onChatbox: boolean };

function phoneInput(text: string): string | null {
  const parsed = parsePhoneNumberFromString(text, "US");
  return parsed?.isPossible() ? parsed.number : null;
}

/** Pick people and agents, then write the first message. With ?add=cnv_… it adds people to a group. */
export default function NewMessage() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const me = useMe();
  const { add } = useLocalSearchParams<{ add?: string }>();
  const conversations = chat.use((s) => s.conversations);
  const [query, setQuery] = useState("");
  const [recipients, setRecipients] = useState<Recipient[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [contacts, setContacts] = useState<DeviceContact[]>([]);
  const [busy, setBusy] = useState(false);
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);

  // Agents you can message, filtered as you type.
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      void api.agents
        .search(query.replace(/^@/, ""))
        .then((r) => live && setAgents(r.agents))
        .catch(() => {});
    }, 150);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query]);

  // Device contacts, marked when they're already on Chatbox.
  useEffect(() => {
    if (Platform.OS === "web") return;
    void (async () => {
      const { status } = await Contacts.requestPermissionsAsync();
      if (status !== "granted") return;
      const { data } = await Contacts.getContactsAsync({ fields: [Contacts.Fields.PhoneNumbers], pageSize: 2000 });
      const list: DeviceContact[] = [];
      for (const c of data) {
        const number = c.phoneNumbers?.[0]?.number;
        if (c.name && number) list.push({ name: c.name, phone: number, onChatbox: false });
      }
      list.sort((a, b) => a.name.localeCompare(b.name));
      const { matches } = await api.contacts.match(list.slice(0, 1000).map((c) => c.phone)).catch(() => ({ matches: [] }));
      const known = new Set(matches.map((m) => m.input));
      setContacts(list.map((c) => ({ ...c, onChatbox: known.has(c.phone) })));
    })().catch(() => {});
  }, []);

  // People you already talk to.
  const people = useMemo(() => {
    const seen = new Map<string, Profile>();
    for (const c of Object.values(conversations)) {
      for (const p of c.participants) {
        if (p.kind === "user" && p.id !== me?.id && !seen.has(p.id)) seen.set(p.id, p.profile);
      }
    }
    return [...seen.values()];
  }, [conversations, me?.id]);

  const chosen = new Set(recipients.map((r) => r.key));
  const q = query.trim().toLowerCase().replace(/^@/, "");
  const suggestions: Recipient[] = [];
  const typedPhone = phoneInput(query);
  if (typedPhone && !chosen.has(`phone:${typedPhone}`)) {
    suggestions.push({ key: `phone:${typedPhone}`, label: formatPhone(typedPhone), input: { phone: typedPhone }, detail: "Phone number" });
  }
  for (const agent of agents) {
    if (chosen.has(`agent:${agent.id}`)) continue;
    suggestions.push({
      key: `agent:${agent.id}`,
      label: agent.name,
      input: { agent_id: agent.id },
      profile: agent,
      detail: `@${agent.handle}${agent.description ? ` · ${agent.description}` : ""}`,
    });
  }
  for (const person of people) {
    if (chosen.has(`user:${person.id}`)) continue;
    const name = displayName(person).toLowerCase();
    if (q && !name.includes(q) && !(person.kind === "user" && person.phone?.includes(q))) continue;
    suggestions.push({
      key: `user:${person.id}`,
      label: displayName(person),
      input: { user_id: person.id },
      profile: person,
      detail: person.kind === "user" ? formatPhone(person.phone) : undefined,
    });
  }
  for (const contact of contacts) {
    if (q && !contact.name.toLowerCase().includes(q)) continue;
    const phone = phoneInput(contact.phone);
    if (!phone || chosen.has(`phone:${phone}`)) continue;
    suggestions.push({
      key: `phone:${phone}`,
      label: contact.name,
      input: { phone },
      detail: `${formatPhone(phone)}${contact.onChatbox ? " · On Chatbox" : ""}`,
    });
    if (suggestions.length > 80) break;
  }

  const choose = (r: Recipient) => {
    setRecipients((list) => [...list, r]);
    setQuery("");
    input.current?.focus();
  };

  const start = async (draft: Draft): Promise<boolean> => {
    if (!recipients.length) {
      input.current?.focus();
      return false;
    }
    setBusy(true);
    try {
      const conversation = await api.conversations.create({
        participants: recipients.map((r) => r.input),
        group: recipients.length > 1 ? true : undefined,
      });
      upsertConversation(conversation);
      void send(conversation.id, draft);
      router.replace({ pathname: "/chat/[id]", params: { id: conversation.id } });
      return true;
    } catch (e) {
      alertError("Couldn't start the conversation", e);
      setBusy(false);
      return false;
    }
  };

  const addPeople = async () => {
    if (!add || !recipients.length) return;
    setBusy(true);
    try {
      upsertConversation(await api.conversations.addParticipants(add, recipients.map((r) => r.input)));
      router.back();
    } catch (e) {
      alertError("Couldn't add them", e);
      setBusy(false);
    }
  };

  return (
    <View style={[styles.screen, { backgroundColor: theme.background }]}>
      <Stack.Screen
        options={{
          title: add ? "Add People" : "New Message",
          headerLeft: () => null,
          headerRight: () => (
            <Pressable onPress={add ? () => void addPeople() : () => router.back()} hitSlop={10} disabled={busy}>
              <Text style={{ color: theme.accent, fontSize: 17, fontWeight: add ? "600" : "400" }}>
                {add ? "Add" : "Cancel"}
              </Text>
            </Pressable>
          ),
        }}
      />
      <View style={[styles.to, { borderBottomColor: theme.separator }]}>
        <Text style={[styles.toLabel, { color: theme.secondaryLabel }]}>To:</Text>
        <View style={styles.tokens}>
          {recipients.map((r) => (
            <Pressable
              key={r.key}
              onPress={() => setRecipients((list) => list.filter((x) => x.key !== r.key))}
              style={[styles.token, { backgroundColor: theme.dark ? "#0A84FF33" : "#007AFF1A" }]}
            >
              <Text style={[styles.tokenText, { color: theme.accent }]}>{r.label}</Text>
            </Pressable>
          ))}
          <TextInput
            ref={input}
            value={query}
            onChangeText={setQuery}
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={recipients.length ? "" : "Name, number or @agent"}
            placeholderTextColor={theme.tertiaryLabel}
            onKeyPress={(e) => {
              if (e.nativeEvent.key === "Backspace" && !query && recipients.length) setRecipients((l) => l.slice(0, -1));
            }}
            onSubmitEditing={() => suggestions[0] && choose(suggestions[0])}
            style={[styles.toInput, { color: theme.label }]}
          />
        </View>
      </View>

      <FlatList
        data={suggestions}
        keyExtractor={(r) => r.key}
        keyboardShouldPersistTaps="handled"
        // Rows stay reachable above the keyboard.
        renderScrollComponent={(props) => <KeyboardAwareScrollView {...props} />}
        renderItem={({ item }) => (
          <Pressable
            onPress={() => choose(item)}
            style={({ pressed }) => [styles.suggestion, pressed && { backgroundColor: theme.cellPressed }]}
          >
            {item.profile ? (
              <Avatar profile={item.profile} size={40} />
            ) : (
              <View style={[styles.phoneIcon, { backgroundColor: theme.fill }]}>
                <Icon name="person" size={20} color={theme.secondaryLabel} />
              </View>
            )}
            <View style={[styles.suggestionText, { borderBottomColor: theme.separator }]}>
              <View style={styles.suggestionTop}>
                <Text style={[styles.suggestionName, { color: theme.label }]} numberOfLines={1}>
                  {item.label}
                </Text>
                {item.profile?.kind === "agent" ? (
                  <View style={[styles.badge, { backgroundColor: theme.agentBottom }]}>
                    <Text style={styles.badgeText}>AGENT</Text>
                  </View>
                ) : null}
              </View>
              {item.detail ? (
                <Text style={[styles.detail, { color: theme.secondaryLabel }]} numberOfLines={1}>
                  {item.detail}
                </Text>
              ) : null}
            </View>
          </Pressable>
        )}
        ListEmptyComponent={
          <Text style={[styles.empty, { color: theme.secondaryLabel }]}>
            Type a phone number, a name, or an agent's @handle.
          </Text>
        }
      />

      {!add ? (
        <KeyboardStickyView offset={{ closed: 0, opened: Math.max(0, insets.bottom - 8) }}>
          <Composer meId={me?.id} onSend={start} />
        </KeyboardStickyView>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  to: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    minHeight: 46,
  },
  toLabel: { fontSize: 17, marginTop: 6, marginRight: 6 },
  tokens: { flex: 1, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 4 },
  token: { borderRadius: 6, paddingHorizontal: 7, paddingVertical: 4 },
  tokenText: { fontSize: 16 },
  toInput: {
    flexGrow: 1,
    minWidth: 120,
    fontSize: 17,
    paddingVertical: 6,
    ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {}),
  },
  suggestion: { flexDirection: "row", alignItems: "center", paddingLeft: 16, gap: 12 },
  phoneIcon: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  suggestionText: { flex: 1, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, paddingRight: 16 },
  suggestionTop: { flexDirection: "row", alignItems: "center", gap: 6 },
  suggestionName: { fontSize: 17, fontWeight: "500", flexShrink: 1 },
  badge: { borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1 },
  badgeText: { color: "#FFFFFF", fontSize: 10, fontWeight: "700", letterSpacing: 0.5 },
  detail: { fontSize: 14, marginTop: 1 },
  empty: { textAlign: "center", marginTop: 40, paddingHorizontal: 40, fontSize: 15 },
});
