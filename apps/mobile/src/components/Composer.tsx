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
import { LinearGradient } from "expo-linear-gradient";
import * as ImagePicker from "expo-image-picker";
import { useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import Animated, { FadeIn, ZoomIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ChatMessage, Draft } from "../lib/chat";
import { formatDuration, messagePreview } from "../lib/format";
import { fromDocument, fromPickerAsset, guessType, type LocalFile } from "../lib/upload";
import { useTheme } from "../theme";
import { Avatar } from "./Avatar";
import { EffectPicker } from "./EffectPicker";
import { Glass, GlassButton } from "./Glass";
import { Icon, type IconName } from "./Icon";
import { VideoPoster } from "./VideoPoster";
import { Waveform } from "./VoiceNote";
import { alertError, permissionOff } from "../lib/dialogs";

const haptic = () => {
  if (Platform.OS !== "web") void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
};

/** Height of the field and the + button. */
const FIELD = 40;

/** The gap under the composer at rest, and how much of it goes away when the keyboard is up. */
export function useComposerInsets(): { rest: number; lift: number } {
  const insets = useSafeAreaInsets();
  const rest = Math.max(insets.bottom - 6, 10);
  return { rest, lift: rest - 10 };
}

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
  background,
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
  /** The color behind the composer, when it isn't the screen's own. */
  background?: string;
}) {
  const theme = useTheme();
  const behind = background ?? theme.background;
  const { rest } = useComposerInsets();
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
    // iOS can't present a picker while the menu is still going away.
    if (Platform.OS === "ios") await new Promise((done) => setTimeout(done, 350));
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
    <View style={[styles.wrap, { paddingBottom: rest }]}>
      {/* Messages fade out as they pass behind the field. */}
      <LinearGradient
        pointerEvents="none"
        colors={[`${behind}00`, `${behind}CC`, behind]}
        locations={[0, 0.45, 1]}
        style={[StyleSheet.absoluteFill, { top: -10 }]}
      />
      {suggestions.length ? (
        <Glass style={styles.suggestions}>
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
        </Glass>
      ) : null}

      <Modal visible={menuOpen} transparent animationType="none" onRequestClose={() => setMenuOpen(false)} statusBarTranslucent>
        <Animated.View entering={FadeIn.duration(160)} style={StyleSheet.absoluteFill}>
          <Pressable
            style={[StyleSheet.absoluteFill, { backgroundColor: theme.dark ? "#00000073" : "#FFFFFF8C" }]}
            onPress={() => setMenuOpen(false)}
            accessibilityRole="button"
            accessibilityLabel="Close"
          />
        </Animated.View>
        <Animated.View entering={ZoomIn.duration(200)} style={[styles.menuPlace, { bottom: rest }]}>
          <Glass style={styles.menu}>
            <MenuItem icon="camera" label="Camera" color="#8E8E93" onPress={() => void pick("camera")} />
            <MenuItem icon="photos" label="Photos" color="#34C759" onPress={() => void pick("photos")} />
            <MenuItem
              icon="waveform"
              label="Audio"
              color="#FF3B30"
              onPress={() => {
                setMenuOpen(false);
                setRecording(true);
              }}
            />
            <MenuItem icon="file" label="Files" color="#0A84FF" onPress={() => void pick("files")} />
          </Glass>
        </Animated.View>
      </Modal>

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
          <GlassButton
            icon="plus"
            iconSize={19}
            size={FIELD}
            label="Add attachment"
            onPress={() => {
              Keyboard.dismiss();
              setMenuOpen(true);
            }}
          />
          <Glass style={styles.field}>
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
                    {file.kind === "image" ? (
                      <Image source={{ uri: file.uri }} style={styles.thumb} contentFit="cover" />
                    ) : file.kind === "video" ? (
                      <VideoPoster uri={file.uri} style={styles.thumb}>
                        <Icon name="play" size={20} color="#FFFFFF" />
                        {file.durationMs ? <Text style={styles.trayDuration}>{formatDuration(file.durationMs)}</Text> : null}
                      </VideoPoster>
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
                placeholderTextColor={theme.secondaryLabel}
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
                  <Icon name={editing ? "check" : "send"} size={17} color="#FFFFFF" weight="bold" />
                </Pressable>
              ) : (
                <Pressable onPress={() => setRecording(true)} style={styles.mic} accessibilityLabel="Record audio" hitSlop={6}>
                  <Icon name="waveform" size={21} color={theme.secondaryLabel} weight="medium" />
                </Pressable>
              )}
            </View>
          </Glass>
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
        <Icon name={icon} size={19} color="#FFFFFF" />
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
      <GlassButton icon="close" iconSize={17} size={FIELD} label="Cancel recording" onPress={onCancel} />
      <Glass style={[styles.field, styles.recording]}>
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
          <Icon name="send" size={17} color="#FFFFFF" weight="bold" />
        </Pressable>
      </Glass>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingTop: 6, paddingHorizontal: 14 },
  row: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  field: { flex: 1, borderRadius: FIELD / 2 },
  inputRow: { flexDirection: "row", alignItems: "flex-end" },
  input: {
    flex: 1,
    fontSize: 17,
    lineHeight: 22,
    minHeight: FIELD,
    maxHeight: 150,
    paddingLeft: 15,
    paddingRight: 6,
    paddingTop: 9,
    paddingBottom: 9,
    ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {}),
  },
  send: { width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", margin: 4 },
  mic: { width: FIELD + 2, height: FIELD, alignItems: "center", justifyContent: "center" },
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
  trayDuration: {
    position: "absolute",
    right: 6,
    bottom: 4,
    color: "#FFFFFF",
    fontSize: 10,
    fontWeight: "600",
    textShadowColor: "#0008",
    textShadowRadius: 2,
  },
  remove: { position: "absolute", top: 3, right: 3, backgroundColor: "#FFFFFFCC", borderRadius: 10 },
  menuPlace: { position: "absolute", left: 14, transformOrigin: "bottom left" },
  menu: { borderRadius: 32, paddingVertical: 10, minWidth: 210, overflow: "hidden" },
  menuItem: { flexDirection: "row", alignItems: "center", gap: 14, paddingLeft: 16, paddingRight: 24, paddingVertical: 9 },
  menuIcon: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center" },
  menuLabel: { fontSize: 19 },
  suggestions: {
    position: "absolute",
    left: 62,
    right: 14,
    bottom: "100%",
    marginBottom: 6,
    borderRadius: 22,
    overflow: "hidden",
    zIndex: 20,
  },
  suggestion: { flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 8 },
  suggestionName: { fontSize: 16, fontWeight: "600" },
  recording: { flexDirection: "row", alignItems: "center", paddingLeft: 15, gap: 8, minHeight: FIELD },
  recDot: { width: 10, height: 10, borderRadius: 5 },
  recTime: { fontSize: 15, fontVariant: ["tabular-nums"] },
});
