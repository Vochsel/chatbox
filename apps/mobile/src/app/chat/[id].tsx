import type { Agent, Conversation, MessageEffect } from "@chatbox/protocol";
import { router, Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, FlatList, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { KeyboardStickyView, useReanimatedKeyboardAnimation } from "react-native-keyboard-controller";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Avatar, ConversationAvatar } from "../../components/Avatar";
import { CHAT_HEADER, ChatHeader } from "../../components/ChatHeader";
import { Composer, useComposerInsets } from "../../components/Composer";
import { isScreenEffect, ScreenEffect } from "../../components/Effects";
import { Icon } from "../../components/Icon";
import { MessageItem, type MeasuredMessage, type RowLayout } from "../../components/MessageItem";
import { MessageMenu, type MenuAction } from "../../components/MessageMenu";
import { TypingBubble } from "../../components/TypingDots";
import {
  chat,
  consumeEffect,
  discard,
  edit,
  fetchConversation,
  isMine,
  loadOlder,
  loadThread,
  markRead,
  retry,
  send,
  setViewing,
  toggleReaction,
  unsend,
  useConversation,
  useThread,
  type ChatMessage,
} from "../../lib/chat";
import { conversationTitle, firstName, formatTime, others, profileFor } from "../../lib/format";
import { resetTyping, sendTyping } from "../../lib/realtime";
import { useMe } from "../../lib/session";
import { useTheme } from "../../theme";
import { actionSheet, alertError } from "../../lib/dialogs";
import { startReport } from "../../lib/safety";

const HOUR = 60 * 60_000;
const RUN_GAP = 5 * 60_000;

const ms = (iso: string) => new Date(iso).getTime();
const sameSender = (a: ChatMessage, b: ChatMessage) => a.sender.kind === b.sender.kind && a.sender.id === b.sender.id;

/** Decides, for each message, its timestamp header, name, avatar, tail, spacing and status line. */
function computeLayouts(messages: ChatMessage[], conversation: Conversation | undefined, meId: string | undefined, hasMore: boolean) {
  const isGroup = conversation?.type === "group" && others(conversation, meId).length > 1;
  const layouts: RowLayout[] = [];
  // Like Messages: "Delivered" / "Read" sits under your latest message only while it is the last one.
  const newestSent = messages.findIndex((m) => !m.local);
  const newestMine = newestSent >= 0 && isMine(messages[newestSent]!) && !messages[newestSent]!.unsent_at ? newestSent : -1;
  const newestSending = messages.findIndex((m) => m.local?.status === "sending");
  const reader = conversation && !isGroup ? others(conversation, meId)[0] : undefined;

  messages.forEach((m, i) => {
    const older = messages[i + 1];
    const newer = messages[i - 1];
    const showTimestamp = older ? ms(m.created_at) - ms(older.created_at) > HOUR : !hasMore;
    const joinsOlder =
      !!older && sameSender(older, m) && !showTimestamp && ms(m.created_at) - ms(older.created_at) < RUN_GAP && !older.unsent_at && !m.unsent_at;
    const newerHeader = !!newer && ms(newer.created_at) - ms(m.created_at) > HOUR;
    const joinsNewer =
      !!newer && sameSender(m, newer) && !newerHeader && ms(newer.created_at) - ms(m.created_at) < RUN_GAP && !newer.unsent_at && !m.unsent_at;
    const mine = isMine(m);

    let status: RowLayout["status"] = null;
    if (m.local?.status === "failed") status = { text: "Not Delivered", error: true };
    else if (i === newestSending) status = { text: "Sending…" };
    else if (i === newestMine && (newestSending === -1 || newestSending > i)) {
      const read = reader?.last_read_message_id && reader.last_read_message_id >= m.id && reader.last_read_at;
      status = { text: read ? `Read ${formatTime(reader!.last_read_at!)}` : "Delivered" };
    }

    layouts.push({
      showTimestamp,
      showName: isGroup && !mine && !joinsOlder,
      avatarSlot: isGroup && !mine,
      showAvatar: isGroup && !mine && !joinsNewer,
      tail: !joinsNewer,
      gapAbove: (joinsOlder ? 2 : showTimestamp ? 0 : 10) + (m.reactions.length ? 20 : 0),
      status,
    });
  });
  return layouts;
}

export default function ChatScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  // A different conversation is a different screen: no draft or reply carries over.
  return <Chat key={id} id={id} />;
}

/** Rows keep their key when a sending bubble becomes the sent message. */
const rowKey = (m: ChatMessage) => (m.client_id ? `${m.sender.kind}:${m.sender.id}:${m.client_id}` : m.id);

function Chat({ id }: { id: string }) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const me = useMe();
  const conversation = useConversation(id);
  const thread = useThread(id);
  const typing = chat.use((s) => s.typing[id]);
  const freshEffects = chat.use((s) => s.freshEffects);
  const [menu, setMenu] = useState<MeasuredMessage | null>(null);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [screenEffect, setScreenEffect] = useState<{ id: string; effect: MessageEffect; text: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reveal = useSharedValue(0);
  const list = useRef<FlatList<ChatMessage>>(null);
  const unread = chat.use((s) => Object.values(s.conversations).reduce((n, c) => n + (c.id === id ? 0 : c.unread_count), 0));

  // The list ends where the keyboard begins. A short conversation stays at the top of the screen
  // until the keyboard needs the room; a long one is pushed up, newest message in view.
  const { rest: restInset, lift } = useComposerInsets();
  const [composerHeight, setComposerHeight] = useState(restInset + 52);
  const keyboard = useReanimatedKeyboardAnimation();
  const frame = useAnimatedStyle(
    () => ({ marginBottom: Math.max(0, -keyboard.height.value - lift * keyboard.progress.value) }),
    [lift],
  );

  useEffect(() => {
    if (!conversation) void fetchConversation(id).catch(() => setError("This conversation isn't available."));
    void loadThread(id).catch(() => setError("Couldn't load messages."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      setViewing(id);
      markRead(id);
      // Updates may have been missed while this was off screen.
      if (chat.get().threads[id]?.stale) void loadThread(id).catch(() => {});
      return () => {
        setViewing(null);
        sendTyping(id, "stop");
        resetTyping();
      };
    }, [id]),
  );

  // Read new messages as they arrive while the conversation is open.
  const newest = thread.messages[0];
  useEffect(() => {
    if (newest && !newest.local && !isMine(newest) && chat.get().viewing === id) markRead(id);
  }, [newest?.id, id, newest]);

  // Play the first screen effect that arrived live.
  useEffect(() => {
    if (screenEffect) return;
    const hit = thread.messages.find((m) => isScreenEffect(freshEffects[m.id]));
    if (hit) setScreenEffect({ id: hit.id, effect: freshEffects[hit.id]!, text: hit.text });
  }, [freshEffects, thread.messages, screenEffect]);

  const layouts = useMemo(
    () => computeLayouts(thread.messages, conversation, me?.id, !!thread.nextBefore),
    [thread.messages, thread.nextBefore, conversation, me?.id],
  );
  const byId = useMemo(() => new Map(thread.messages.map((m) => [m.id, m])), [thread.messages]);

  const title = conversation ? conversationTitle(conversation, me?.id) : "";
  const rest = conversation ? others(conversation, me?.id) : [];
  const agents = rest.map((p) => p.profile).filter((p): p is Agent => p.kind === "agent");
  const typers = Object.keys(typing ?? {});

  const onAction = (message: ChatMessage, action: MenuAction) => {
    if (action === "reply") setReplyTo(message);
    if (action === "edit") setEditing(message);
    if (action === "unsend") void unsend(message).catch((e) => alertError("Couldn't unsend", e));
    if (action === "report") {
      startReport({
        conversationId: id,
        messageId: message.id,
        subject: message.sender,
        name: firstName(profileFor(conversation, message.sender)),
        onBlocked: conversation?.type === "direct" ? () => router.dismissTo("/") : undefined,
      });
    }
  };

  const onRetry = (message: ChatMessage) => {
    actionSheet({
      title: "Not Delivered",
      message: message.local?.error ?? "This message wasn't sent.",
      options: [
        { label: "Try Again", onPress: () => void retry(message) },
        { label: "Delete Message", style: "destructive", onPress: () => discard(message) },
      ],
    });
  };

  const pan = Gesture.Pan()
    .activeOffsetX(-14)
    .failOffsetY([-12, 12])
    .onUpdate((e) => {
      reveal.value = Math.max(-72, Math.min(0, e.translationX));
    })
    .onEnd(() => {
      reveal.value = withSpring(0, { damping: 18, stiffness: 180 });
    });

  const only = rest.length === 1 ? rest[0]!.profile : undefined;
  const intro =
    only?.kind === "agent" ? (
      <Text style={[styles.intro, { color: theme.secondaryLabel }]}>
        AI agent · @{only.handle}
        {only.description ? `\n${only.description}` : ""}
      </Text>
    ) : undefined;
  const openDetails = () => router.push({ pathname: "/details/[id]", params: { id } });

  const typingRow = typers.length ? (
    <View style={styles.typingRow}>
      {conversation?.type === "group" && rest.length > 1 ? (
        <Avatar profile={profileFor(conversation, { kind: typers[0]!.split(":")[0]!, id: typers[0]!.split(":")[1]! })} size={28} />
      ) : null}
      <TypingBubble />
    </View>
  ) : undefined;

  const headerSpace = Platform.OS === "ios" ? insets.top + CHAT_HEADER + 8 : 8;

  return (
    <View style={[styles.screen, { backgroundColor: theme.background }]}>
      <Stack.Screen
        options={{
          title,
          headerTitleAlign: "center",
          headerStyle: { backgroundColor: theme.background },
          headerTitle: () =>
            conversation ? (
              <Pressable
                onPress={openDetails}
                style={styles.headerTitle}
                accessibilityLabel={`${title}, details`}
              >
                <ConversationAvatar conversation={conversation} meId={me?.id} size={Platform.OS === "web" ? 34 : 28} />
                <View style={styles.headerName}>
                  <Text style={[styles.headerNameText, { color: theme.label }]} numberOfLines={1}>
                    {title}
                  </Text>
                  <Icon name="chevronRight" size={8} color={theme.tertiaryLabel} weight="bold" />
                </View>
              </Pressable>
            ) : null,
        }}
      />

      {error && !thread.loaded ? (
        <View style={styles.center}>
          <Text style={{ color: theme.secondaryLabel }}>{error}</Text>
        </View>
      ) : !thread.loaded ? (
        <View style={styles.center}>
          <ActivityIndicator />
        </View>
      ) : (
        <GestureDetector gesture={pan}>
          <Animated.View style={[styles.screen, frame]}>
            <FlatList
              ref={list}
              data={thread.messages}
              inverted
              keyExtractor={rowKey}
              keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
              keyboardShouldPersistTaps="handled"
              contentInsetAdjustmentBehavior="never"
              automaticallyAdjustsScrollIndicatorInsets={false}
              // Inverted: the top of the list is the bottom of the screen.
              scrollIndicatorInsets={{ top: composerHeight, bottom: headerSpace }}
              contentContainerStyle={[styles.messages, { paddingTop: composerHeight + 6, paddingBottom: headerSpace }]}
              renderItem={({ item, index }) => (
                <MessageItem
                  message={item}
                  layout={layouts[index]!}
                  mine={isMine(item)}
                  sender={profileFor(conversation, item.sender)}
                  replyTo={item.reply_to_id ? byId.get(item.reply_to_id) : undefined}
                  meId={me?.id}
                  reveal={reveal}
                  effect={freshEffects[item.id]}
                  onLongPress={setMenu}
                  onRetry={onRetry}
                  onEffectDone={consumeEffect}
                />
              )}
              ListHeaderComponent={typingRow}
              ListFooterComponent={
                thread.nextBefore ? <ActivityIndicator style={styles.older} /> : intro
              }
              onEndReached={() => void loadOlder(id)}
              onEndReachedThreshold={0.6}
              // Reading older messages isn't disturbed by new ones; at the bottom, new ones scroll in.
              maintainVisibleContentPosition={{ minIndexForVisible: 0, autoscrollToTopThreshold: 120 }}
            />
          </Animated.View>
        </GestureDetector>
      )}

      {Platform.OS === "ios" ? (
        <ChatHeader
          conversation={conversation}
          meId={me?.id}
          title={title}
          unread={unread}
          onBack={() => (router.canGoBack() ? router.back() : router.replace("/"))}
          onDetails={openDetails}
        />
      ) : null}

      <KeyboardStickyView
        offset={{ closed: 0, opened: lift }}
        style={styles.composer}
        onLayout={(e) => setComposerHeight(e.nativeEvent.layout.height)}
      >
        <Composer
          meId={me?.id}
          placeholder={agents.length === 1 && rest.length === 1 ? `Message ${agents[0]!.name}` : "Message"}
          mentionable={agents}
          replyTo={replyTo}
          replyName={replyTo ? (isMine(replyTo) ? "yourself" : firstName(profileFor(conversation, replyTo.sender))) : undefined}
          onCancelReply={() => setReplyTo(null)}
          editing={editing}
          onCancelEdit={() => setEditing(null)}
          onTyping={(state) => sendTyping(id, state)}
          onSend={(draft) => {
            void send(id, draft);
            list.current?.scrollToOffset({ offset: 0, animated: true });
          }}
          onEdit={(message, text) => void edit(message, text).catch((e) => alertError("Couldn't edit", e))}
        />
      </KeyboardStickyView>

      <MessageMenu
        key={menu?.message.id ?? "none"}
        target={menu}
        meId={me?.id}
        onClose={() => setMenu(null)}
        onReact={(message, type) => void toggleReaction(message, type).catch(() => {})}
        onAction={onAction}
      />

      {screenEffect ? (
        <ScreenEffect
          key={screenEffect.id}
          effect={screenEffect.effect}
          text={screenEffect.text}
          onDone={() => {
            consumeEffect(screenEffect.id);
            setScreenEffect(null);
          }}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  headerTitle: { alignItems: "center", gap: 1, maxWidth: 220 },
  headerName: { flexDirection: "row", alignItems: "center", gap: 2 },
  headerNameText: { fontSize: 11, fontWeight: "500" },
  messages: { flexGrow: 1, justifyContent: "flex-end" },
  composer: { position: "absolute", left: 0, right: 0, bottom: 0 },
  intro: { fontSize: 12, textAlign: "center", lineHeight: 16, paddingTop: 12, paddingHorizontal: 40 },
  older: { paddingVertical: 16 },
  typingRow: { flexDirection: "row", alignItems: "flex-end", gap: 8, paddingHorizontal: 20, paddingTop: 10 },
});
