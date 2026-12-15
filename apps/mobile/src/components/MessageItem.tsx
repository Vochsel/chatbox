import type { MessageEffect, Profile } from "@chatbox/protocol";
import * as Haptics from "expo-haptics";
import { memo, useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { interpolate, useAnimatedStyle, type SharedValue } from "react-native-reanimated";
import type { ChatMessage } from "../lib/chat";
import { chatTimestamp, findUrls, firstName, formatTime, isBigEmoji, messagePreview } from "../lib/format";
import { metrics, useTheme } from "../theme";
import { Attachment, HOLD_MS } from "./Attachments";
import { Avatar } from "./Avatar";
import { Bubble } from "./Bubble";
import { useBubbleEffect } from "./Effects";
import { Icon } from "./Icon";
import { LinkPreview } from "./LinkPreview";
import { MessageText } from "./MessageText";
import { ReactionBadges } from "./Reactions";
import { Dots } from "./TypingDots";

export type RowLayout = {
  showTimestamp: boolean;
  showName: boolean;
  /** Reserve the avatar column (others' messages in groups). */
  avatarSlot: boolean;
  /** Draw the avatar in it (last message of a run). */
  showAvatar: boolean;
  tail: boolean;
  gapAbove: number;
  status: { text: string; error?: boolean } | null;
};

export type MeasuredMessage = { message: ChatMessage; x: number; y: number; width: number; height: number };

/** Attachments, text and link card: everything inside one message, without row chrome. */
export function MessageBody({
  message,
  mine,
  tail,
  meId,
  showReactions = true,
  onLongPress,
}: {
  message: ChatMessage;
  mine: boolean;
  tail: boolean;
  meId?: string;
  showReactions?: boolean;
  /** For parts with a tap of their own, which would otherwise swallow the hold. */
  onLongPress?: () => void;
}) {
  const theme = useTheme();
  const [inkRevealed, setInkRevealed] = useState(false);
  const text = message.text ?? "";
  const urls = message.attachments.length === 0 ? findUrls(text) : [];
  const onlyUrl = urls.length === 1 && text.trim() === urls[0];
  const big = message.attachments.length === 0 && isBigEmoji(text);
  const hasText = text.length > 0 && !onlyUrl;
  const uploading = message.local?.status === "sending";
  const ink = message.effect === "invisible_ink" && !inkRevealed;
  const fg = mine ? theme.sentText : theme.receivedText;
  const bg = mine ? theme.sentBubble : theme.receivedBubble;

  const pieces: React.ReactNode[] = [];
  message.attachments.forEach((media, i) => {
    const last = i === message.attachments.length - 1 && !hasText && !urls.length;
    pieces.push(
      <Attachment
        key={media.id + i}
        media={media}
        mine={mine}
        tail={tail && last}
        uploading={uploading}
        onLongPress={onLongPress}
      />,
    );
  });
  if (big) {
    pieces.push(<MessageText key="text" text={text.trim()} color={fg} big />);
  } else if (hasText) {
    pieces.push(
      <Pressable key="text" disabled={!ink} onPress={() => setInkRevealed(true)} onLongPress={onLongPress} delayLongPress={HOLD_MS}>
        <Bubble color={bg} mine={mine} tail={tail && urls.length === 0}>
          {ink ? <InkVeil text={text} color={fg} /> : <MessageText text={text} color={fg} />}
        </Bubble>
      </Pressable>,
    );
  } else if (message.streaming && message.attachments.length === 0) {
    pieces.push(
      <Bubble key="streaming" color={bg} mine={mine} tail={tail}>
        <Dots />
      </Bubble>,
    );
  }
  if (urls[0]) pieces.push(<LinkPreview key="link" url={urls[0]} onLongPress={onLongPress} />);

  return (
    <View style={[styles.body, { alignItems: mine ? "flex-end" : "flex-start" }]}>
      {pieces}
      {showReactions ? <ReactionBadges reactions={message.reactions} mine={mine} meId={meId} /> : null}
    </View>
  );
}

/** Hidden text under shimmering dots, until tapped. */
function InkVeil({ text, color }: { text: string; color: string }) {
  return (
    <View>
      <Text style={[styles.inkText]}>{text}</Text>
      <View style={[StyleSheet.absoluteFill, styles.inkDots]}>
        {Array.from({ length: Math.min(80, Math.max(16, text.length * 2)) }, (_, i) => (
          <View
            key={i}
            style={{
              width: 2.5,
              height: 2.5,
              borderRadius: 2,
              margin: 1.6,
              backgroundColor: color,
              opacity: 0.25 + ((i * 37) % 10) / 14,
            }}
          />
        ))}
      </View>
    </View>
  );
}

/**
 * The message being replied to: an outline on the side it was sent from, with a line that leads
 * down to the reply.
 */
function ReplyQuote({ reply, mine, meId, inset }: { reply: ChatMessage; mine: boolean; meId?: string; inset: number }) {
  const theme = useTheme();
  const replyMine = reply.sender.kind === "user" && reply.sender.id === meId;
  const line = { borderColor: theme.quoteLine };
  const across = replyMine !== mine;
  return (
    <View style={[styles.quoteRow, { flexDirection: replyMine ? "row-reverse" : "row", marginLeft: inset }]}>
      <View style={[styles.quoteBubble, line]}>
        <Text style={[styles.quoteText, { color: theme.secondaryLabel }]} numberOfLines={2}>
          {messagePreview(reply, undefined, meId) || "Message"}
        </Text>
      </View>
      {across ? (
        <View style={[styles.quoteLine, line, mine ? styles.quoteLineRight : styles.quoteLineLeft]} />
      ) : null}
    </View>
  );
}

function Row({
  message,
  layout,
  mine,
  sender,
  replyTo,
  meId,
  reveal,
  effect,
  onLongPress,
  onRetry,
  onEffectDone,
}: {
  message: ChatMessage;
  layout: RowLayout;
  mine: boolean;
  sender?: Profile;
  replyTo?: ChatMessage;
  meId?: string;
  reveal: SharedValue<number>;
  effect?: MessageEffect;
  onLongPress: (measured: MeasuredMessage) => void;
  onRetry: (message: ChatMessage) => void;
  onEffectDone: (id: string) => void;
}) {
  const theme = useTheme();
  const bodyRef = useRef<React.ComponentRef<typeof View>>(null);
  const effectStyle = useBubbleEffect(effect, mine, () => onEffectDone(message.id));

  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: mine ? reveal.value : 0 }] }));
  const sideTime = useAnimatedStyle(() => ({
    opacity: interpolate(reveal.value, [-70, -10], [1, 0], "clamp"),
    transform: [{ translateX: reveal.value + 72 }],
  }));

  if (message.unsent_at) {
    const who = mine ? "You" : firstName(sender);
    return (
      <View style={{ paddingTop: layout.gapAbove }}>
        {layout.showTimestamp ? <Timestamp iso={message.created_at} /> : null}
        <Text style={[styles.notice, { color: theme.secondaryLabel }]}>{who} unsent a message.</Text>
      </View>
    );
  }

  const measure = () => {
    if (message.local) return;
    if (Platform.OS !== "web") void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    bodyRef.current?.measureInWindow((x, y, width, height) => onLongPress({ message, x, y, width, height }));
  };
  // A text bubble reads as one item: who, what, when. Bubbles with attachments
  // leave their parts (play buttons, photos) reachable on their own.
  const textOnly = message.attachments.length === 0;
  const spoken = [
    mine ? "You" : sender?.kind === "agent" ? sender.name : firstName(sender),
    message.text ?? "",
    formatTime(message.created_at),
    message.edited_at && !message.streaming ? "edited" : null,
    message.reactions.length ? `${message.reactions.length} ${message.reactions.length === 1 ? "reaction" : "reactions"}` : null,
    message.local?.status === "failed" ? "not delivered" : null,
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <View style={{ paddingTop: layout.gapAbove }}>
      {layout.showTimestamp ? <Timestamp iso={message.created_at} /> : null}
      {layout.showName ? (
        <Text style={[styles.name, { color: theme.secondaryLabel }]} numberOfLines={1}>
          {sender?.kind === "agent" ? `${sender.name}` : firstName(sender)}
        </Text>
      ) : null}
      {replyTo ? (
        <ReplyQuote reply={replyTo} mine={mine} meId={meId} inset={layout.avatarSlot ? metrics.chatAvatar + 8 : 0} />
      ) : null}
      <View style={styles.row}>
        <Animated.View style={[styles.line, mine ? styles.lineMine : styles.lineTheirs, slide]}>
          {layout.avatarSlot ? (
            <View style={styles.avatarSlot}>{layout.showAvatar ? <Avatar profile={sender} size={metrics.chatAvatar} /> : null}</View>
          ) : null}
          <View style={[styles.column, { alignItems: mine ? "flex-end" : "flex-start" }]}>
            <Animated.View style={effectStyle}>
              <Pressable
                ref={bodyRef}
                onLongPress={measure}
                delayLongPress={HOLD_MS}
                onPress={message.local?.status === "failed" ? () => onRetry(message) : undefined}
                accessible={textOnly}
                accessibilityLabel={textOnly ? spoken : undefined}
                accessibilityHint={textOnly && !message.local ? "Double-tap and hold for tapbacks, reply and more." : undefined}
                accessibilityActions={message.local ? undefined : [{ name: "longpress", label: "Tapback, reply and more" }]}
                onAccessibilityAction={({ nativeEvent }) => nativeEvent.actionName === "longpress" && measure()}
              >
                <MessageBody message={message} mine={mine} tail={layout.tail} meId={meId} onLongPress={measure} />
              </Pressable>
            </Animated.View>
            {message.edited_at && !message.streaming ? (
              <Text style={[styles.edited, { color: theme.accent }]}>Edited</Text>
            ) : null}
          </View>
          {message.local?.status === "failed" ? (
            <Pressable
              onPress={() => onRetry(message)}
              hitSlop={8}
              style={styles.failed}
              accessibilityRole="button"
              accessibilityLabel="Not delivered. Try again"
            >
              <Icon name="warning" size={22} color={theme.destructive} />
            </Pressable>
          ) : null}
        </Animated.View>
        <Animated.Text style={[styles.sideTime, { color: theme.secondaryLabel }, sideTime]}>
          {formatTime(message.created_at)}
        </Animated.Text>
      </View>
      {layout.status ? (
        <Text
          style={[
            styles.status,
            { color: layout.status.error ? theme.destructive : theme.secondaryLabel, textAlign: mine ? "right" : "left" },
          ]}
        >
          {layout.status.text}
        </Text>
      ) : null}
    </View>
  );
}

export const MessageItem = memo(Row);

export function Timestamp({ iso }: { iso: string }) {
  const theme = useTheme();
  const { day, time } = chatTimestamp(iso);
  return (
    <Text style={[styles.timestamp, { color: theme.secondaryLabel }]}>
      <Text style={styles.timestampDay}>{day}</Text> {time}
    </Text>
  );
}

/** Re-renders now and then, so relative times stay current. */
export function useNow(intervalMs = 30_000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

const styles = StyleSheet.create({
  row: { paddingHorizontal: 16 },
  line: { flexDirection: "row", alignItems: "flex-end" },
  lineMine: { justifyContent: "flex-end", paddingLeft: "22%" },
  lineTheirs: { justifyContent: "flex-start", paddingRight: "22%" },
  column: { flexShrink: 1 },
  body: { gap: 2 },
  avatarSlot: { width: metrics.chatAvatar, marginRight: 8, marginBottom: 1 },
  name: { fontSize: 11.5, marginLeft: 16 + metrics.chatAvatar + 8 + 12, marginBottom: 2, marginTop: 2 },
  timestamp: { textAlign: "center", fontSize: 11.5, marginTop: 12, marginBottom: 6 },
  timestampDay: { fontWeight: "600" },
  status: { fontSize: 11.5, marginTop: 3, marginHorizontal: 20, fontWeight: "500" },
  edited: { fontSize: 11.5, marginTop: 2, marginHorizontal: 8, fontWeight: "500" },
  notice: { textAlign: "center", fontSize: 12, marginVertical: 6 },
  sideTime: { position: "absolute", right: 0, bottom: 10, fontSize: 11.5, width: 64, textAlign: "right", paddingRight: 12 },
  failed: { marginLeft: 6, marginBottom: 6 },
  quoteRow: { paddingHorizontal: 16, marginTop: 4, marginBottom: 5 },
  quoteBubble: { maxWidth: "66%", borderRadius: 16, borderWidth: 1.5, paddingHorizontal: 11, paddingVertical: 6 },
  quoteText: { fontSize: 14, lineHeight: 18 },
  quoteLine: { flex: 1, marginTop: 15, marginBottom: -5, borderTopWidth: 1.5 },
  quoteLineLeft: { marginLeft: 18, borderLeftWidth: 1.5, borderTopLeftRadius: 16 },
  quoteLineRight: { marginRight: 18, borderRightWidth: 1.5, borderTopRightRadius: 16 },
  inkText: { fontSize: metrics.bubbleFont, lineHeight: metrics.bubbleLineHeight, color: "transparent" },
  inkDots: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", overflow: "hidden" },
});
