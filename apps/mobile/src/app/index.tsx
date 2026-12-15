import type { Conversation } from "@chatbox/protocol";
import { router, Stack } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { FlatList, Platform, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ConversationAvatar } from "../components/Avatar";
import { closeOpenRow, ConversationRow } from "../components/ConversationRow";
import { Icon } from "../components/Icon";
import { api } from "../lib/api";
import { chat, loadConversations, markRead, removeConversation, upsertConversation } from "../lib/chat";
import { conversationTitle, messagePreview } from "../lib/format";
import { connection } from "../lib/realtime";
import { useMe } from "../lib/session";
import { useTheme } from "../theme";
import { confirm } from "../lib/dialogs";

/** What the list shows, chosen from the filter button. */
const FILTERS = {
  all: { title: "Messages", icon: "bubble.left.and.bubble.right", test: () => true },
  unread: { title: "Unread", icon: "message.badge", test: (c: Conversation) => c.unread_count > 0 },
  agents: { title: "Agents", icon: "sparkles", test: (c: Conversation) => c.participants.some((p) => p.kind === "agent") },
  groups: { title: "Groups", icon: "person.2", test: (c: Conversation) => c.type === "group" },
} as const;
type Filter = keyof typeof FILTERS;

const FOREVER = "9999-12-31T23:59:59.000Z";

export default function Messages() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const me = useMe();
  const conversations = chat.use((s) => s.conversations);
  const order = chat.use((s) => s.order);
  const loaded = chat.use((s) => s.loaded);
  const typing = chat.use((s) => s.typing);
  const online = connection.use((s) => s.state);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  /** Conversations ticked while selecting, or null when not selecting. */
  const [selected, setSelected] = useState<string[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const selecting = selected !== null;
  const { pinned, rest } = useMemo(() => {
    const q = query.trim().toLowerCase();
    const all = order
      .map((id) => conversations[id]!)
      .filter(Boolean)
      .filter(FILTERS[filter].test);
    const matches = q
      ? all.filter(
          (c) =>
            conversationTitle(c, me?.id).toLowerCase().includes(q) ||
            messagePreview(c.last_message, c, me?.id).toLowerCase().includes(q) ||
            c.participants.some((p) => p.profile.kind === "agent" && p.profile.handle.toLowerCase().includes(q.replace(/^@/, ""))),
        )
      : all;
    // Pins sit on top of the full list only.
    const flat = !!q || filter !== "all" || selecting;
    return {
      pinned: flat ? [] : matches.filter((c) => c.settings.pinned),
      rest: flat ? matches : matches.filter((c) => !c.settings.pinned),
    };
  }, [order, conversations, query, filter, selecting, me?.id]);

  const open = useCallback((id: string) => router.push({ pathname: "/chat/[id]", params: { id } }), []);
  const toggle = useCallback(
    (id: string) => setSelected((list) => (list?.includes(id) ? list.filter((x) => x !== id) : [...(list ?? []), id])),
    [],
  );
  const readSelected = () => {
    for (const id of selected?.length ? selected : rest.map((c) => c.id)) if (conversations[id]?.unread_count) markRead(id);
    setSelected(null);
  };
  const deleteSelected = () => {
    const list = (selected ?? []).map((id) => conversations[id]!).filter(Boolean);
    const many = list.length > 1;
    confirm(
      many ? `Delete ${list.length} Conversations?` : "Delete Conversation?",
      `${many ? "These conversations" : "This conversation"} will be deleted from this account.`,
      "Delete",
      () => {
        for (const c of list) {
          removeConversation(c.id);
          void api.conversations.hide(c.id).catch(() => upsertConversation(c));
        }
        setSelected(null);
      },
    );
  };

  const pin = useCallback(async (c: Conversation) => {
    upsertConversation({ ...c, settings: { ...c.settings, pinned: !c.settings.pinned } });
    upsertConversation(await api.conversations.settings(c.id, { pinned: !c.settings.pinned }).catch(() => c));
  }, []);

  const mute = useCallback(async (c: Conversation) => {
    const muted = !!c.settings.muted_until && c.settings.muted_until > new Date().toISOString();
    const muted_until = muted ? null : FOREVER;
    upsertConversation({ ...c, settings: { ...c.settings, muted_until } });
    upsertConversation(await api.conversations.settings(c.id, { muted_until }).catch(() => c));
  }, []);

  const remove = useCallback((c: Conversation) => {
    const doIt = async () => {
      removeConversation(c.id);
      await api.conversations.hide(c.id).catch(() => upsertConversation(c));
    };
    confirm("Delete Conversation?", "This conversation will be deleted from this account.", "Delete", () => void doIt());
  }, []);

  const refresh = async () => {
    setRefreshing(true);
    await loadConversations().catch(() => {});
    setRefreshing(false);
  };

  const header = (
    <View>
      {Platform.OS === "web" ? (
        <View style={[styles.search, { backgroundColor: theme.fill }]}>
          <Icon name="search" size={16} color={theme.secondaryLabel} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search"
            placeholderTextColor={theme.secondaryLabel}
            style={[styles.searchInput, { color: theme.label }]}
          />
        </View>
      ) : null}
      {online === "offline" ? (
        <Text style={[styles.banner, { color: theme.secondaryLabel }]}>Waiting for network…</Text>
      ) : null}
      {pinned.length ? (
        <View style={styles.pins}>
          {pinned.map((c) => (
            <Pressable key={c.id} style={styles.pin} onPress={() => open(c.id)} onLongPress={() => void pin(c)}>
              <View>
                <ConversationAvatar conversation={c} meId={me?.id} size={84} />
                {c.unread_count > 0 ? (
                  <View style={[styles.pinDot, { backgroundColor: theme.accent, borderColor: theme.background }]} />
                ) : null}
              </View>
              <Text style={[styles.pinName, { color: theme.label }]} numberOfLines={1}>
                {conversationTitle(c, me?.id)}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );

  return (
    <View style={[styles.screen, { backgroundColor: theme.background }]}>
      <Stack.Screen
        options={{
          title: FILTERS[filter].title,
          headerLargeTitle: true,
          headerTransparent: Platform.OS === "ios",
          headerLargeStyle: { backgroundColor: "transparent" },
          headerSearchBarOptions:
            Platform.OS === "web"
              ? undefined
              : {
                  placeholder: "Search",
                  onChangeText: (e) => setQuery(e.nativeEvent.text),
                  onCancelButtonPress: () => setQuery(""),
                  hideWhenScrolling: true,
                },
          ...(Platform.OS === "ios"
            ? null
            : {
                headerLeft: () => (
                  <Pressable onPress={() => router.push("/settings")} hitSlop={10} accessibilityLabel="Settings">
                    <Icon name="personCircle" size={24} color={theme.accent} />
                  </Pressable>
                ),
                headerRight: () => (
                  <Pressable onPress={() => router.push("/new")} hitSlop={10} accessibilityLabel="New message">
                    <Icon name="compose" size={23} color={theme.accent} />
                  </Pressable>
                ),
              }),
        }}
      />
      {Platform.OS === "ios" ? (
        <>
          <Stack.Toolbar placement="left">
            <Stack.Toolbar.Button
              hidden={!selecting}
              icon="checkmark"
              accessibilityLabel="Done"
              onPress={() => setSelected(null)}
              variant="done"
              tintColor={theme.accent}
            />
            <Stack.Toolbar.Menu hidden={selecting}>
              <Stack.Toolbar.Label>Edit</Stack.Toolbar.Label>
              <Stack.Toolbar.MenuAction icon="checkmark.circle" onPress={() => setSelected([])}>
                Select Messages
              </Stack.Toolbar.MenuAction>
              <Stack.Toolbar.MenuAction icon="sparkles" onPress={() => router.push("/agents")}>
                My Agents
              </Stack.Toolbar.MenuAction>
              <Stack.Toolbar.MenuAction icon="person.crop.circle" onPress={() => router.push("/settings")}>
                Settings
              </Stack.Toolbar.MenuAction>
            </Stack.Toolbar.Menu>
          </Stack.Toolbar>
          <Stack.Toolbar placement="right">
            <Stack.Toolbar.Menu
              hidden={selecting}
              icon="line.3.horizontal.decrease"
              accessibilityLabel="Filter"
              tintColor={filter === "all" ? theme.label : theme.accent}
            >
              {(Object.keys(FILTERS) as Filter[]).map((key) => (
                <Stack.Toolbar.MenuAction key={key} icon={FILTERS[key].icon} isOn={filter === key} onPress={() => setFilter(key)}>
                  {FILTERS[key].title}
                </Stack.Toolbar.MenuAction>
              ))}
            </Stack.Toolbar.Menu>
          </Stack.Toolbar>
          <Stack.Toolbar>
            <Stack.Toolbar.Button hidden={!selecting} onPress={readSelected}>
              {selected?.length ? "Read" : "Read All"}
            </Stack.Toolbar.Button>
            <Stack.Toolbar.Spacer hidden={!selecting} />
            <Stack.Toolbar.Button hidden={!selecting} disabled={!selected?.length} onPress={deleteSelected}>
              Delete
            </Stack.Toolbar.Button>
            <Stack.Toolbar.SearchBarSlot hidden={selecting} />
            <Stack.Toolbar.Spacer hidden={selecting} width={8} />
            <Stack.Toolbar.Button
              hidden={selecting}
              icon="square.and.pencil"
              accessibilityLabel="New message"
              onPress={() => router.push("/new")}
              separateBackground
            />
          </Stack.Toolbar>
        </>
      ) : null}
      <FlatList
        data={rest}
        keyExtractor={(c) => c.id}
        contentInsetAdjustmentBehavior="automatic"
        // iOS insets the list itself; Android edge-to-edge needs room above the navigation bar.
        contentContainerStyle={Platform.OS === "android" ? { paddingBottom: insets.bottom + 8 } : undefined}
        ListHeaderComponent={header}
        extraData={selected}
        onScrollBeginDrag={closeOpenRow}
        renderItem={({ item }) => (
          <ConversationRow
            conversation={item}
            meId={me?.id}
            typing={Object.keys(typing[item.id] ?? {}).length > 0}
            selected={selected ? selected.includes(item.id) : undefined}
            onPress={selecting ? toggle : open}
            onPin={pin}
            onMute={mute}
            onDelete={remove}
          />
        )}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
        ListEmptyComponent={
          loaded && pinned.length === 0 ? (
            <View style={styles.empty}>
              <Text style={[styles.emptyTitle, { color: theme.label }]}>{query ? "No Results" : filter === "all" ? "No Messages" : `No ${FILTERS[filter].title}`}</Text>
              {!query && filter === "all" ? (
                <>
                  <Text style={[styles.emptyText, { color: theme.secondaryLabel }]}>
                    Start a conversation with a person or an AI agent.
                  </Text>
                  <Pressable onPress={() => router.push("/new")}>
                    <Text style={[styles.emptyAction, { color: theme.accent }]}>New Message</Text>
                  </Pressable>
                </>
              ) : null}
            </View>
          ) : undefined
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginHorizontal: 16,
    marginTop: 8,
    marginBottom: 4,
    borderRadius: 10,
    paddingHorizontal: 8,
    height: 36,
  },
  searchInput: { flex: 1, fontSize: 17, ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {}) },
  banner: { textAlign: "center", fontSize: 13, paddingVertical: 6 },
  pins: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", paddingHorizontal: 12, paddingTop: 8, paddingBottom: 4 },
  pin: { width: "33.33%", alignItems: "center", paddingVertical: 8, gap: 6 },
  pinDot: { position: "absolute", top: 2, left: 2, width: 16, height: 16, borderRadius: 8, borderWidth: 2 },
  pinName: { fontSize: 13, maxWidth: 100 },
  empty: { alignItems: "center", paddingTop: 120, paddingHorizontal: 40, gap: 8 },
  emptyTitle: { fontSize: 22, fontWeight: "700" },
  emptyText: { fontSize: 16, textAlign: "center", lineHeight: 21 },
  emptyAction: { fontSize: 17, marginTop: 10 },
});
