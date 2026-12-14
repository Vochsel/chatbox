import type { Agent, MessageEffect } from "@chatbox/protocol";
import {
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from "expo-audio";
import * as DocumentPicker from "expo-document-picker";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { useEffect, useMemo, useRef, useState } from "react";
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ChatMessage, Draft } from "../lib/chat";
import { formatDuration, messagePreview } from "../lib/format";
import { fromDocument, fromPickerAsset, guessType, type LocalFile } from "../lib/upload";
import { useTheme } from "../theme";
import { Avatar } from "./Avatar";
import { BUBBLE_EFFECTS, SCREEN_EFFECTS } from "./Effects";
import { Icon, type IconName } from "./Icon";
import { Waveform } from "./VoiceNote";
import { alertError, permissionOff } from "../lib/dialogs";

const haptic = () => {
  if (Platform.OS !== "web") void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
};

export function Composer({
  onSend,
  onEdit,
  onTyping,
  replyTo,
  replyName,
  onCancelReply,
  editing,
  onCancelEdit,
  mentionable = [],
  placeholder = "Message",
  meId,
}: {
  /** Return (or resolve) false if it wasn't sent, to put the draft back. */
  onSend: (draft: Draft) => void | boolean | Promise<boolean | void>;
  onEdit?: (message: ChatMessage, text: string) => void;
  onTyping?: (state: "start" | "stop") => void;
  replyTo?: ChatMessage | null;
  replyName?: string;
  onCancelReply?: () => void;
  editing?: ChatMessage | null;
  onCancelEdit?: () => void;
  mentionable?: Agent[];
  placeholder?: string;
  meId?: string;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [text, setText] = useState("");
  const [files, setFiles] = useState<LocalFile[]>([]);
  const [menuOpen, setMenuOpen] = useState(false);
  const [effectsOpen, setEffectsOpen] = useState(false);
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  const [recording, setRecording] = useState(false);
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);

  useEffect(() => {
    if (editing) {
      setText(editing.text ?? "");
      input.current?.focus();
    }
  }, [editing]);
  useEffect(() => {
    if (replyTo) input.current?.focus();
  }, [replyTo]);

  const canSend = text.trim().length > 0 || files.length > 0;

  const mentionQuery = useMemo(() => {
    const before = text.slice(0, selection.end);
    const match = before.match(/(?:^|\s)@([a-z0-9_-]*)$/i);
    return match ? match[1]!.toLowerCase() : null;
  }, [text, selection.end]);
  const suggestions =
    mentionQuery === null
      ? []
      : mentionable
          .filter((a) => a.handle.toLowerCase().startsWith(mentionQuery) || a.name.toLowerCase().startsWith(mentionQuery))
          .slice(0, 5);

  const insertMention = (agent: Agent) => {
    const before = text.slice(0, selection.end).replace(/@([a-z0-9_-]*)$/i, `@${agent.handle} `);
    const after = text.slice(selection.end);
    setText(before + after);
    setSelection({ start: before.length, end: before.length });
  };

  const changeText = (value: string) => {
    setText(value);
    onTyping?.(value.trim() ? "start" : "stop");
  };

  const submit = (effect?: MessageEffect) => {
    if (!canSend) return;
    haptic();
    if (editing) {
      onEdit?.(editing, text.trim());
      onCancelEdit?.();
    } else {
      const draft = { text: text.trim(), files, replyToId: replyTo?.id ?? null, effect: effect ?? null };
      const sent = onSend(draft);
      const restore = (ok: boolean | void) => {
        if (ok !== false) return;
        setText(draft.text);
        setFiles(draft.files);
      };
      if (sent instanceof Promise) void sent.then(restore, () => restore(false));
      else restore(sent);
      onCancelReply?.();
    }
    setText("");
    setFiles([]);
    onTyping?.("stop");
  };

  const pick = async (source: "camera" | "photos" | "files") => {
    setMenuOpen(false);
    try {
      if (source === "files") {
        const result = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
        if (!result.canceled) setFiles((f) => [...f, ...result.assets.map(fromDocument)].slice(0, 10));
        return;
      }
      if (source === "camera") {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) return permissionOff("Camera Access Is Off", "Turn it on in Settings to take photos and videos.");
      }
      const options: ImagePicker.ImagePickerOptions = {
        mediaTypes: ["images", "videos"],
        quality: 0.85,
        allowsMultipleSelection: source === "photos",
        selectionLimit: 10,
        videoMaxDuration: 300,
      };
      const result =
        source === "camera" ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
      if (!result.canceled) setFiles((f) => [...f, ...result.assets.map(fromPickerAsset)].slice(0, 10));
    } catch (error) {
      alertError("Couldn't add that", error);
    }
  };

  const banner = editing
    ? { label: "Editing message", text: editing.text ?? "", cancel: () => (onCancelEdit?.(), setText("")) }
    : replyTo
      ? { label: `Replying to ${replyName ?? "message"}`, text: messagePreview(replyTo, undefined, meId), cancel: onCancelReply }
      : null;

  return (
    <View style={[styles.wrap, { paddingBottom: Math.max(insets.bottom, 8), backgroundColor: theme.background }]}>
      {suggestions.length ? (
        <View style={[styles.suggestions, { backgroundColor: theme.cell, borderColor: theme.separator }]}>
          {suggestions.map((agent) => (
            <Pressable
              key={agent.id}
              onPress={() => insertMention(agent)}
              style={({ pressed }) => [styles.suggestion, pressed && { backgroundColor: theme.cellPressed }]}
            >
              <Avatar profile={agent} size={28} />
              <Text style={[styles.suggestionName, { color: theme.label }]}>{agent.name}</Text>
              <Text style={{ color: theme.secondaryLabel }}>@{agent.handle}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      {menuOpen ? (
        <View style={[styles.menu, { backgroundColor: theme.cell, shadowColor: "#000" }]}>
          <MenuItem icon="camera" label="Camera" color="#8E8E93" onPress={() => void pick("camera")} />
          <MenuItem icon="photos" label="Photos" color="#34C759" onPress={() => void pick("photos")} />
          <MenuItem icon="file" label="Files" color="#0A84FF" onPress={() => void pick("files")} />
          <MenuItem
            icon="mic"
            label="Audio"
            color="#FF9F0A"
            onPress={() => {
              setMenuOpen(false);
              setRecording(true);
            }}
          />
        </View>
      ) : null}

      {recording ? (
        <VoiceRecorder
          onCancel={() => setRecording(false)}
          onDone={(file) => {
            setRecording(false);
            onSend({ files: [file], replyToId: replyTo?.id ?? null });
            onCancelReply?.();
          }}
        />
      ) : (
        <View style={styles.row}>
          <Pressable
            onPress={() => setMenuOpen((v) => !v)}
            style={[styles.plus, { backgroundColor: theme.fill }]}
            accessibilityLabel="Add attachment"
            hitSlop={6}
          >
            <Icon name={menuOpen ? "close" : "plus"} size={18} color={theme.secondaryLabel} weight="semibold" />
          </Pressable>
          <View style={[styles.field, { borderColor: theme.composerBorder, backgroundColor: theme.composerBackground }]}>
            {banner ? (
              <View style={[styles.banner, { borderBottomColor: theme.separator }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.bannerLabel, { color: theme.accent }]}>{banner.label}</Text>
                  <Text style={[styles.bannerText, { color: theme.secondaryLabel }]} numberOfLines={1}>
                    {banner.text}
                  </Text>
                </View>
                <Pressable onPress={banner.cancel} hitSlop={8} accessibilityRole="button" accessibilityLabel="Cancel">
                  <Icon name="closeCircle" size={18} color={theme.tertiaryLabel} />
                </Pressable>
              </View>
            ) : null}
            {files.length ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tray}>
                {files.map((file, i) => (
                  <View key={file.uri + i} style={styles.thumbWrap}>
                    {file.kind === "image" || (file.kind === "video" && Platform.OS !== "ios") ? (
                      <Image source={{ uri: file.uri }} style={styles.thumb} contentFit="cover" />
                    ) : file.kind === "video" ? (
                      // iOS can't draw a frame from a video file here: show a tile instead.
                      <View style={[styles.thumb, styles.fileThumb, { backgroundColor: "#1C1C1E" }]}>
                        <Icon name="play" size={22} color="#FFFFFF" />
                        {file.durationMs ? (
                          <Text style={[styles.fileThumbName, { color: "#FFFFFF" }]}>{formatDuration(file.durationMs)}</Text>
                        ) : null}
                      </View>
                    ) : (
                      <View style={[styles.thumb, styles.fileThumb, { backgroundColor: theme.fill }]}>
                        <Icon name="file" size={22} color={theme.secondaryLabel} />
                        <Text style={[styles.fileThumbName, { color: theme.secondaryLabel }]} numberOfLines={2}>
                          {file.name}
                        </Text>
                      </View>
                    )}
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Remove ${file.name}`}
                      style={styles.remove}
                      hitSlop={6}
                      onPress={() => setFiles((f) => f.filter((_, j) => j !== i))}
                    >
                      <Icon name="closeCircle" size={20} color="#3A3A3C" />
                    </Pressable>
                  </View>
                ))}
              </ScrollView>
            ) : null}
            <View style={styles.inputRow}>
              <TextInput
                ref={input}
                value={text}
                onChangeText={changeText}
                onSelectionChange={(e) => setSelection(e.nativeEvent.selection)}
                placeholder={placeholder}
                placeholderTextColor={theme.tertiaryLabel}
                multiline
                style={[styles.input, { color: theme.label }]}
                onFocus={() => setMenuOpen(false)}
                onKeyPress={(e) => {
                  // Enter sends on the web; Shift+Enter makes a new line.
                  const native = e.nativeEvent as unknown as { key: string; shiftKey?: boolean };
                  if (Platform.OS === "web" && native.key === "Enter" && !native.shiftKey) {
                    (e as unknown as { preventDefault: () => void }).preventDefault();
                    submit();
                  }
                }}
                accessibilityLabel="Message"
              />
              {canSend ? (
                <Pressable
                  onPress={() => submit()}
                  onLongPress={() => !editing && setEffectsOpen(true)}
                  delayLongPress={350}
                  style={[styles.send, { backgroundColor: theme.accent }]}
                  accessibilityLabel={editing ? "Save edit" : "Send"}
                  hitSlop={6}
                >
                  <Icon name={editing ? "check" : "send"} size={16} color="#FFFFFF" weight="bold" />
                </Pressable>
              ) : (
                <Pressable onPress={() => setRecording(true)} style={styles.mic} accessibilityLabel="Record audio" hitSlop={6}>
                  <Icon name="waveform" size={20} color={theme.tertiaryLabel} weight="medium" />
                </Pressable>
              )}
            </View>
          </View>
        </View>
      )}

      <EffectPicker
        visible={effectsOpen}
        onClose={() => setEffectsOpen(false)}
        onPick={(effect) => {
          setEffectsOpen(false);
          submit(effect);
        }}
        preview={text}
      />
    </View>
  );
}

function MenuItem({ icon, label, color, onPress }: { icon: IconName; label: string; color: string; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.menuItem, pressed && { backgroundColor: theme.cellPressed }]}>
      <View style={[styles.menuIcon, { backgroundColor: color }]}>
        <Icon name={icon} size={18} color="#FFFFFF" />
      </View>
      <Text style={[styles.menuLabel, { color: theme.label }]}>{label}</Text>
    </Pressable>
  );
}

/** Records an audio message, drawing its waveform live. */
function VoiceRecorder({ onCancel, onDone }: { onCancel: () => void; onDone: (file: LocalFile) => void }) {
  const theme = useTheme();
  const recorder = useAudioRecorder({ ...RecordingPresets.HIGH_QUALITY, isMeteringEnabled: true });
  const state = useAudioRecorderState(recorder, 80);
  const levels = useRef<number[]>([]);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const permission = await AudioModule.requestRecordingPermissionsAsync();
      if (!permission.granted) {
        permissionOff("Microphone Access Is Off", "Turn it on in Settings to record audio messages.");
        return onCancel();
      }
      await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
      await recorder.prepareToRecordAsync();
      if (cancelled) return;
      recorder.record();
      setReady(true);
    })().catch((error) => {
      alertError("Couldn't record", error);
      onCancel();
    });
    return () => {
      cancelled = true;
      if (recorder.isRecording) void recorder.stop().catch(() => {});
      void setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false }).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (state.isRecording && typeof state.metering === "number") {
    // Metering is dBFS (-160..0); map the useful -55..0 range onto 0..1.
    levels.current.push(Math.min(1, Math.max(0.04, (state.metering + 55) / 55)));
  }
  const recent = levels.current.slice(-30);
  const shown = [...Array.from({ length: Math.max(0, 30 - recent.length) }, () => 0.04), ...recent];

  const finish = async () => {
    await recorder.stop();
    const uri = recorder.uri;
    if (!uri) return onCancel();
    const all = levels.current;
    const waveform = Array.from({ length: 60 }, (_, i) => {
      const slice = all.slice(Math.floor((i * all.length) / 60), Math.floor(((i + 1) * all.length) / 60) || 1);
      return slice.length ? Math.max(...slice) : 0.04;
    });
    const name = uri.split("/").pop() || "audio.m4a";
    onDone({
      uri,
      name,
      mimeType: guessType(name, Platform.OS === "web" ? "audio/webm" : "audio/mp4"),
      kind: "audio",
      durationMs: state.durationMillis,
      waveform,
      voiceNote: true,
    });
  };

  return (
    <View style={styles.row}>
      <Pressable onPress={onCancel} style={[styles.plus, { backgroundColor: theme.fill }]} accessibilityLabel="Cancel recording">
        <Icon name="close" size={16} color={theme.secondaryLabel} weight="semibold" />
      </Pressable>
      <View style={[styles.field, styles.recording, { borderColor: theme.composerBorder }]}>
        <View style={[styles.recDot, { backgroundColor: ready ? theme.destructive : theme.tertiaryLabel }]} />
        <Text style={[styles.recTime, { color: theme.label }]}>{formatDuration(state.durationMillis)}</Text>
        <View style={{ flex: 1, alignItems: "flex-end", overflow: "hidden" }}>
          <Waveform samples={shown} progress={1} color={theme.accent} dim={theme.fill} height={22} />
        </View>
        <Pressable
          onPress={() => void finish()}
          disabled={!ready}
          style={[styles.send, { backgroundColor: theme.accent, opacity: ready ? 1 : 0.4 }]}
          accessibilityLabel="Send audio message"
        >
          <Icon name="send" size={16} color="#FFFFFF" weight="bold" />
        </Pressable>
      </View>
    </View>
  );
}

/** Long-press send: pick a bubble or screen effect. */
function EffectPicker({
  visible,
  onClose,
  onPick,
  preview,
}: {
  visible: boolean;
  onClose: () => void;
  onPick: (effect: MessageEffect) => void;
  preview: string;
}) {
  const theme = useTheme();
  const [tab, setTab] = useState<"bubble" | "screen">("bubble");
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.effectBackdrop} onPress={onClose}>
        <Pressable style={[styles.effectSheet, { backgroundColor: theme.groupedBackground }]} onPress={() => {}}>
          <Text style={[styles.effectTitle, { color: theme.label }]}>Send with effect</Text>
          <View style={[styles.segment, { backgroundColor: theme.fill }]}>
            {(["bubble", "screen"] as const).map((t) => (
              <Pressable
                key={t}
                onPress={() => setTab(t)}
                style={[styles.segmentItem, tab === t && { backgroundColor: theme.cell }]}
              >
                <Text style={{ color: theme.label, fontWeight: "600", fontSize: 13 }}>{t === "bubble" ? "Bubble" : "Screen"}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={[styles.effectPreview, { backgroundColor: theme.sentBubble }]} numberOfLines={2}>
            {preview || "Attachment"}
          </Text>
          {(tab === "bubble" ? BUBBLE_EFFECTS : SCREEN_EFFECTS).map((item) => (
            <Pressable
              key={item.effect}
              onPress={() => onPick(item.effect)}
              style={({ pressed }) => [styles.effectRow, { backgroundColor: pressed ? theme.cellPressed : theme.cell }]}
            >
              <Text style={[styles.effectLabel, { color: theme.label }]}>
                {"emoji" in item ? `${item.emoji}  ` : ""}
                {item.label}
              </Text>
              <Icon name="send" size={16} color={theme.accent} weight="bold" />
            </Pressable>
          ))}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingTop: 6, paddingHorizontal: 8 },
  row: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  plus: { width: 34, height: 34, borderRadius: 17, alignItems: "center", justifyContent: "center", marginBottom: 1 },
  field: { flex: 1, borderWidth: StyleSheet.hairlineWidth * 2, borderRadius: 18, overflow: "hidden" },
  inputRow: { flexDirection: "row", alignItems: "flex-end" },
  input: {
    flex: 1,
    fontSize: 17,
    lineHeight: 22,
    minHeight: 34,
    maxHeight: 140,
    paddingLeft: 12,
    paddingRight: 6,
    paddingTop: Platform.OS === "ios" ? 7 : 5,
    paddingBottom: Platform.OS === "ios" ? 7 : 5,
    ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {}),
  },
  send: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center", margin: 3 },
  mic: { width: 34, height: 34, alignItems: "center", justifyContent: "center" },
  banner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  bannerLabel: { fontSize: 12, fontWeight: "600" },
  bannerText: { fontSize: 13 },
  tray: { gap: 8, padding: 8 },
  thumbWrap: { position: "relative" },
  thumb: { width: 76, height: 76, borderRadius: 12 },
  fileThumb: { alignItems: "center", justifyContent: "center", padding: 6, gap: 4 },
  fileThumbName: { fontSize: 10, textAlign: "center" },
  remove: { position: "absolute", top: 3, right: 3, backgroundColor: "#FFFFFFCC", borderRadius: 10 },
  menu: {
    position: "absolute",
    left: 8,
    bottom: "100%",
    marginBottom: 6,
    borderRadius: 14,
    paddingVertical: 6,
    minWidth: 190,
    shadowOpacity: 0.18,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
    zIndex: 20,
  },
  menuItem: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 9 },
  menuIcon: { width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  menuLabel: { fontSize: 17 },
  suggestions: {
    position: "absolute",
    left: 50,
    right: 8,
    bottom: "100%",
    marginBottom: 4,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
    zIndex: 20,
  },
  suggestion: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 8 },
  suggestionName: { fontSize: 16, fontWeight: "600" },
  recording: { flexDirection: "row", alignItems: "center", paddingLeft: 12, gap: 8, minHeight: 36 },
  recDot: { width: 10, height: 10, borderRadius: 5 },
  recTime: { fontSize: 15, fontVariant: ["tabular-nums"] },
  effectBackdrop: { flex: 1, backgroundColor: "#0006", justifyContent: "flex-end" },
  effectSheet: { borderTopLeftRadius: 16, borderTopRightRadius: 16, padding: 16, paddingBottom: 34, gap: 8 },
  effectTitle: { fontSize: 17, fontWeight: "600", textAlign: "center", marginBottom: 4 },
  segment: { flexDirection: "row", borderRadius: 9, padding: 2, marginBottom: 8 },
  segmentItem: { flex: 1, alignItems: "center", paddingVertical: 6, borderRadius: 7 },
  effectPreview: {
    alignSelf: "flex-end",
    color: "#FFFFFF",
    fontSize: 17,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 18,
    overflow: "hidden",
    maxWidth: "75%",
    marginBottom: 8,
  },
  effectRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderRadius: 12,
  },
  effectLabel: { fontSize: 17 },
});
