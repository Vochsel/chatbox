import type { Media } from "@chatbox/protocol";
import { Image } from "expo-image";
import { router } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { formatBytes, formatDuration } from "../lib/format";
import { metrics, useTheme } from "../theme";
import { Bubble } from "./Bubble";
import { Icon } from "./Icon";
import { VideoPoster } from "./VideoPoster";
import { VoiceNote } from "./VoiceNote";

/** How long to hold a message before its menu opens. */
export const HOLD_MS = 280;

function fitted(media: Media, maxWidth: number, maxHeight = 320) {
  const ratio = media.width && media.height ? media.width / media.height : 4 / 3;
  let width = Math.min(maxWidth, ratio >= 1 ? maxWidth : maxHeight * ratio);
  let height = width / ratio;
  if (height > maxHeight) {
    height = maxHeight;
    width = height * ratio;
  }
  if (width < 120) {
    width = 120;
    height = Math.min(maxHeight, width / ratio);
  }
  return { width, height };
}

function openViewer(media: Media) {
  router.push({ pathname: "/viewer", params: { url: media.url, kind: media.kind, name: media.filename ?? "" } });
}

type Held = { media: Media; uploading?: boolean; onLongPress?: () => void };

export function ImageAttachment({ media, uploading, onLongPress }: Held) {
  const theme = useTheme();
  const { width: screen } = useWindowDimensions();
  const size = fitted(media, Math.min(screen * 0.66, 280));
  return (
    <Pressable
      onPress={() => !uploading && openViewer(media)}
      onLongPress={onLongPress}
      delayLongPress={HOLD_MS}
      accessibilityRole="imagebutton"
      accessibilityLabel="Photo"
    >
      <Image
        source={{ uri: media.url }}
        style={[styles.media, size, { backgroundColor: theme.fill, opacity: uploading ? 0.6 : 1 }]}
        contentFit="cover"
        transition={120}
        recyclingKey={media.id}
      />
    </Pressable>
  );
}

export function VideoAttachment({ media, uploading, onLongPress }: Held) {
  const { width: screen } = useWindowDimensions();
  const size = fitted(media, Math.min(screen * 0.66, 280));
  return (
    <Pressable
      onPress={() => !uploading && openViewer(media)}
      onLongPress={onLongPress}
      delayLongPress={HOLD_MS}
      accessibilityRole="button"
      accessibilityLabel={media.duration_ms ? `Video, ${formatDuration(media.duration_ms)}` : "Video"}
    >
      <VideoPoster uri={media.url} style={[styles.media, size, { opacity: uploading ? 0.6 : 1 }]}>
        <View style={styles.playBadge}>
          <Icon name="play" size={22} color="#FFFFFF" />
        </View>
        {media.duration_ms ? <Text style={styles.duration}>{formatDuration(media.duration_ms)}</Text> : null}
      </VideoPoster>
    </Pressable>
  );
}

export function FileAttachment({ media, mine, tail, onLongPress }: Held & { mine: boolean; tail: boolean }) {
  const theme = useTheme();
  const color = mine ? theme.sentText : theme.receivedText;
  return (
    <Pressable
      onPress={() => void WebBrowser.openBrowserAsync(media.url).catch(() => {})}
      onLongPress={onLongPress}
      delayLongPress={HOLD_MS}
    >
      <Bubble color={mine ? theme.sentBubble : theme.receivedBubble} mine={mine} tail={tail} style={styles.file}>
        <View style={[styles.fileIcon, { backgroundColor: mine ? "#FFFFFF33" : theme.fill }]}>
          <Icon name="file" size={20} color={color} />
        </View>
        <View style={styles.fileText}>
          <Text style={[styles.fileName, { color }]} numberOfLines={2}>
            {media.filename ?? "File"}
          </Text>
          <Text style={[styles.fileMeta, { color, opacity: 0.7 }]}>
            {formatBytes(media.size)} · {media.content_type.split("/")[1]?.toUpperCase() ?? "FILE"}
          </Text>
        </View>
      </Bubble>
    </Pressable>
  );
}

export function Attachment({
  media,
  mine,
  tail,
  uploading,
  onLongPress,
}: Held & { mine: boolean; tail: boolean }) {
  if (media.voice_note || media.kind === "audio") return <VoiceNote media={media} mine={mine} tail={tail} />;
  if (media.kind === "image") return <ImageAttachment media={media} uploading={uploading} onLongPress={onLongPress} />;
  if (media.kind === "video") return <VideoAttachment media={media} uploading={uploading} onLongPress={onLongPress} />;
  return <FileAttachment media={media} mine={mine} tail={tail} onLongPress={onLongPress} />;
}

const styles = StyleSheet.create({
  media: { borderRadius: metrics.bubbleRadius, overflow: "hidden" },
  playBadge: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: "#00000073",
    alignItems: "center",
    justifyContent: "center",
    paddingLeft: 3,
  },
  duration: {
    position: "absolute",
    right: 10,
    bottom: 8,
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "600",
    textShadowColor: "#0008",
    textShadowRadius: 3,
  },
  file: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 10, maxWidth: 260 },
  fileIcon: { width: 38, height: 38, borderRadius: 8, alignItems: "center", justifyContent: "center" },
  fileText: { flexShrink: 1 },
  fileName: { fontSize: 15, fontWeight: "600" },
  fileMeta: { fontSize: 12, marginTop: 2 },
});
