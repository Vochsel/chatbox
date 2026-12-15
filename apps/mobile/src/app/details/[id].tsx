import type { AgentTrigger, Participant } from "@chatbox/protocol";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Avatar, ConversationAvatar } from "../../components/Avatar";
import { Row, Section } from "../../components/Grouped";
import { Icon } from "../../components/Icon";
import { api } from "../../lib/api";
import { removeConversation, upsertConversation, useConversation, useThread } from "../../lib/chat";
import { conversationTitle, displayName, firstName, formatPhone, others } from "../../lib/format";
import { useMe } from "../../lib/session";
import { fromPickerAsset, uploadFile } from "../../lib/upload";
import { useTheme } from "../../theme";
import { actionSheet, alertError, confirm } from "../../lib/dialogs";
import { confirmBlock, safety, startReport, unblock, useIsBlocked } from "../../lib/safety";

const FOREVER = "9999-12-31T23:59:59.000Z";
const TRIGGERS: { value: AgentTrigger; label: string }[] = [
  { value: "all", label: "All" },
  { value: "mentions", label: "Mentions" },
  { value: "none", label: "Off" },
];


function Segmented({ value, onChange }: { value: AgentTrigger; onChange: (v: AgentTrigger) => void }) {
  const theme = useTheme();
  return (
    <View style={[styles.segment, { backgroundColor: theme.fill }]}>
      {TRIGGERS.map((t) => (
        <Pressable
          key={t.value}
          onPress={() => onChange(t.value)}
          style={[styles.segmentItem, value === t.value && { backgroundColor: theme.cell, ...styles.segmentOn }]}
        >
          <Text style={[styles.segmentText, { color: theme.label }]}>{t.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

export default function Details() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const theme = useTheme();
  const me = useMe();
  const conversation = useConversation(id);
  const thread = useThread(id);
  const [name, setName] = useState<string | null>(null);
  const directOther = conversation?.type === "direct" ? others(conversation, me?.id)[0] : undefined;
  const directBlocked = useIsBlocked(directOther);
  const blocked = safety.use((s) => s.blocked);

  if (!conversation) return <View style={{ flex: 1, backgroundColor: theme.groupedBackground }} />;

  const rest = others(conversation, me?.id);
  const isGroup = conversation.type === "group";
  const muted = !!conversation.settings.muted_until && conversation.settings.muted_until > new Date().toISOString();
  const hasAgents = rest.some((p) => p.kind === "agent");
  const photos = thread.messages.flatMap((m) => m.attachments.filter((a) => a.kind === "image")).slice(0, 12);
  const fail = (e: unknown) => alertError("Something went wrong", e);

  const update = async (patch: Parameters<typeof api.conversations.update>[1]) => {
    try {
      upsertConversation(await api.conversations.update(id, patch));
    } catch (e) {
      fail(e);
    }
  };
  const settings = async (patch: { pinned?: boolean; muted_until?: string | null }) => {
    upsertConversation({ ...conversation, settings: { ...conversation.settings, ...patch } });
    try {
      upsertConversation(await api.conversations.settings(id, patch));
    } catch (e) {
      upsertConversation(conversation);
      fail(e);
    }
  };
  const setTrigger = async (p: Participant, trigger: AgentTrigger) => {
    try {
      upsertConversation(await api.conversations.setAgentTrigger(id, p.id, trigger));
    } catch (e) {
      fail(e);
    }
  };
  const changePhoto = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsEditing: true, aspect: [1, 1], quality: 0.8 });
    if (result.canceled || !result.assets[0]) return;
    try {
      const media = await uploadFile(fromPickerAsset(result.assets[0]));
      await update({ photo_media_id: media.id });
    } catch (e) {
      fail(e);
    }
  };
  const removeMember = (p: Participant) =>
    confirm(`Remove ${displayName(p.profile)}?`, "They won't get new messages from this conversation.", "Remove", () =>
      void api.conversations
        .removeParticipant(id, p.kind, p.id)
        .then(() => api.conversations.get(id))
        .then(upsertConversation)
        .catch(fail),
    );
  const leave = () =>
    confirm("Leave this Conversation?", "You won't get new messages from it.", "Leave", () =>
      void api.conversations
        .removeParticipant(id, "user", me!.id)
        .then(() => {
          removeConversation(id);
          router.dismissTo("/");
        })
        .catch(fail),
    );
  const remove = () =>
    confirm("Delete Conversation?", "It will be removed from this account. Others keep their copy.", "Delete", () =>
      void api.conversations
        .hide(id)
        .then(() => {
          removeConversation(id);
          router.dismissTo("/");
        })
        .catch(fail),
    );

  const single = !isGroup && rest[0] ? rest[0].profile : null;
  const isBlocked = (p: Participant) => blocked.some((b) => b.kind === p.kind && b.id === p.id);
  const goHome = () => router.dismissTo("/");

  const report = (p: Participant, onBlocked?: () => void) =>
    startReport({ conversationId: id, subject: { kind: p.kind, id: p.id }, name: firstName(p.profile), onBlocked });
  const toggleBlock = (p: Participant, onBlocked?: () => void) =>
    isBlocked(p)
      ? void unblock({ kind: p.kind, id: p.id }).catch(fail)
      : confirmBlock({ kind: p.kind, id: p.id }, firstName(p.profile), onBlocked);

  /** Tap a member: message them on their own, block, report or remove them. */
  const memberActions = (p: Participant) => {
    const who = firstName(p.profile);
    actionSheet({
      title: displayName(p.profile),
      options: [
        {
          label: `Message ${who}`,
          onPress: () =>
            void api.conversations
              .create({ participants: [p.kind === "user" ? { user_id: p.id } : { agent_id: p.id }] })
              .then((c) => {
                upsertConversation(c);
                router.push({ pathname: "/chat/[id]", params: { id: c.id } });
              })
              .catch(fail),
        },
        { label: isBlocked(p) ? `Unblock ${who}` : `Block ${who}`, style: isBlocked(p) ? "default" : "destructive", onPress: () => toggleBlock(p) },
        { label: `Report ${who}`, style: "destructive", onPress: () => report(p) },
        { label: "Remove from Conversation", style: "destructive", onPress: () => removeMember(p) },
      ],
    });
  };

  return (
    <ScrollView
      style={{ backgroundColor: theme.groupedBackground }}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
    >
      <Stack.Screen options={{ title: "", headerStyle: { backgroundColor: theme.groupedBackground } }} />
      <View style={styles.hero}>
        <Pressable onPress={isGroup ? () => void changePhoto() : undefined}>
          <ConversationAvatar conversation={conversation} meId={me?.id} size={96} />
        </Pressable>
        {isGroup ? (
          <TextInput
            value={name ?? conversation.name ?? ""}
            onChangeText={setName}
            onEndEditing={() => name !== null && name !== (conversation.name ?? "") && void update({ name: name.trim() || null })}
            placeholder={conversationTitle(conversation, me?.id)}
            placeholderTextColor={theme.label}
            style={[styles.name, styles.nameInput, { color: theme.label }]}
            accessibilityLabel="Conversation name"
          />
        ) : (
          <Text style={[styles.name, { color: theme.label }]}>{conversationTitle(conversation, me?.id)}</Text>
        )}
        <Text style={[styles.subtitle, { color: theme.secondaryLabel }]}>
          {single?.kind === "agent"
            ? `AI agent · @${single.handle}`
            : single?.kind === "user"
              ? formatPhone(single.phone)
              : `${conversation.participants.length} members`}
        </Text>
        {single?.kind === "agent" && single.description ? (
          <Text style={[styles.description, { color: theme.secondaryLabel }]}>{single.description}</Text>
        ) : null}
        {isGroup ? (
          <Pressable onPress={() => void changePhoto()}>
            <Text style={[styles.link, { color: theme.accent }]}>Change Photo</Text>
          </Pressable>
        ) : null}
      </View>

      <Section>
        <Row label="Pin" toggle={conversation.settings.pinned} onToggle={(v) => void settings({ pinned: v })} />
        <Row label="Hide Alerts" toggle={muted} onToggle={(v) => void settings({ muted_until: v ? FOREVER : null })} />
      </Section>

      {isGroup ? (
        <Section
          header={`${conversation.participants.length} Members`}
          footer={hasAgents ? "Choose what each agent hears here: every message, only messages that @mention it, or nothing." : undefined}
        >
          {conversation.participants.map((p) => {
            const isMe = p.kind === "user" && p.id === me?.id;
            const agent = p.profile.kind === "agent" ? p.profile : null;
            return (
              <Pressable
                key={`${p.kind}:${p.id}`}
                style={({ pressed }) => [styles.member, pressed && !isMe && { backgroundColor: theme.cellPressed }]}
                onPress={isMe ? undefined : () => memberActions(p)}
                accessibilityRole={isMe ? undefined : "button"}
                accessibilityHint={isMe ? undefined : "Message, block, report or remove"}
              >
                <Avatar profile={p.profile} size={36} />
                <View style={styles.memberText}>
                  <Text style={[styles.memberName, { color: theme.label }]} numberOfLines={1}>
                    {isMe ? "You" : displayName(p.profile)}
                    {p.role === "admin" ? <Text style={{ color: theme.secondaryLabel, fontWeight: "400" }}>  Admin</Text> : null}
                  </Text>
                  <Text style={[styles.memberDetail, { color: theme.secondaryLabel }]} numberOfLines={1}>
                    {agent ? `@${agent.handle}` : p.profile.kind === "user" && !p.profile.registered ? "Invited" : formatPhone(p.profile.kind === "user" ? p.profile.phone : null)}
                  </Text>
                  {agent ? (
                    <Segmented value={p.trigger ?? agent.group_trigger} onChange={(v) => void setTrigger(p, v)} />
                  ) : null}
                </View>
                {isBlocked(p) ? <Text style={[styles.memberDetail, { color: theme.secondaryLabel }]}>Blocked</Text> : null}
                {!isMe ? <Icon name="more" size={20} color={theme.tertiaryLabel} /> : null}
              </Pressable>
            );
          })}
          <Row
            label="Add People or Agents"
            accent
            onPress={() => router.push({ pathname: "/new", params: { add: id } })}
          />
        </Section>
      ) : (
        <Section>
          <Row label="Add People or Agents" accent onPress={() => router.push({ pathname: "/new", params: { add: id } })} />
        </Section>
      )}

      {isGroup && hasAgents ? (
        <Section
          header="Agent Conversations"
          footer={
            conversation.max_agent_streak === 0
              ? "Agents can reply to each other without limit."
              : `Agents stop hearing each other after ${conversation.max_agent_streak} agent messages in a row, until a person writes.`
          }
        >
          <Row
            label="Reply limit"
            right={
              <View style={styles.stepper}>
                <Pressable
                  onPress={() => void update({ max_agent_streak: Math.max(0, conversation.max_agent_streak - 1) })}
                  style={[styles.stepButton, { backgroundColor: theme.fill }]}
                  accessibilityLabel="Decrease"
                >
                  <Text style={[styles.stepText, { color: theme.label }]}>−</Text>
                </Pressable>
                <Text style={[styles.stepValue, { color: theme.label }]}>
                  {conversation.max_agent_streak === 0 ? "∞" : conversation.max_agent_streak}
                </Text>
                <Pressable
                  onPress={() => void update({ max_agent_streak: conversation.max_agent_streak + 1 })}
                  style={[styles.stepButton, { backgroundColor: theme.fill }]}
                  accessibilityLabel="Increase"
                >
                  <Text style={[styles.stepText, { color: theme.label }]}>+</Text>
                </Pressable>
              </View>
            }
          />
        </Section>
      ) : null}

      {photos.length ? (
        <View style={styles.photoSection}>
          <Text style={[styles.photoHeader, { color: theme.secondaryLabel }]}>Photos</Text>
          <View style={styles.photos}>
            {photos.map((media) => (
              <Pressable
                key={media.id}
                style={styles.photoCell}
                onPress={() => router.push({ pathname: "/viewer", params: { url: media.url, kind: media.kind } })}
              >
                <Image source={{ uri: media.url }} style={styles.photo} contentFit="cover" recyclingKey={media.id} />
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}

      <Section>
        {isGroup ? <Row label="Leave this Conversation" destructive onPress={leave} /> : null}
        <Row label="Delete Conversation" destructive onPress={remove} />
      </Section>

      {!isGroup && rest[0] ? (
        <Section
          footer={
            directBlocked
              ? `You won't see messages from ${firstName(rest[0].profile)} or get notifications from them.`
              : undefined
          }
        >
          <Row
            label={`${directBlocked ? "Unblock" : "Block"} ${firstName(rest[0].profile)}`}
            destructive={!directBlocked}
            accent={directBlocked}
            onPress={() => toggleBlock(rest[0]!, goHome)}
          />
          <Row label={`Report ${firstName(rest[0].profile)}`} destructive onPress={() => report(rest[0]!, goHome)} />
        </Section>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: 48 },
  hero: { alignItems: "center", paddingTop: 12, paddingHorizontal: 24, gap: 4 },
  name: { fontSize: 24, fontWeight: "700", marginTop: 10, textAlign: "center" },
  nameInput: { minWidth: 200, ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {}) },
  subtitle: { fontSize: 15 },
  description: { fontSize: 14, textAlign: "center", marginTop: 4, lineHeight: 19 },
  link: { fontSize: 15, marginTop: 6 },
  member: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 18, paddingVertical: 10 },
  memberText: { flex: 1, gap: 2 },
  memberName: { fontSize: 16, fontWeight: "600" },
  memberDetail: { fontSize: 13 },
  segment: { flexDirection: "row", borderRadius: 8, padding: 2, marginTop: 6, alignSelf: "flex-start" },
  segmentItem: { paddingHorizontal: 12, paddingVertical: 4, borderRadius: 6 },
  segmentOn: { shadowColor: "#000", shadowOpacity: 0.12, shadowRadius: 2, shadowOffset: { width: 0, height: 1 }, elevation: 1 },
  segmentText: { fontSize: 13, fontWeight: "500" },
  stepper: { flexDirection: "row", alignItems: "center", gap: 10 },
  stepButton: { width: 32, height: 28, borderRadius: 7, alignItems: "center", justifyContent: "center" },
  stepText: { fontSize: 18, fontWeight: "500" },
  stepValue: { fontSize: 17, minWidth: 22, textAlign: "center", fontVariant: ["tabular-nums"] },
  photoSection: { marginTop: 22, marginHorizontal: 14 },
  photoHeader: { fontSize: 16, fontWeight: "600", marginLeft: 20, marginBottom: 6 },
  photos: { flexDirection: "row", flexWrap: "wrap" },
  photoCell: { width: "33.333%", aspectRatio: 1, padding: 2 },
  photo: { flex: 1, borderRadius: 14 },
});
