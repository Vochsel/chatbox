import type { Media } from "@chatbox/protocol";
import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { useEffect, useMemo, useRef } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { formatDuration } from "../lib/format";
import { useTheme } from "../theme";
import { Bubble } from "./Bubble";
import { Icon } from "./Icon";

const BARS = 34;

/** Resamples any waveform to a fixed number of bars. */
export function bars(waveform: number[] | null | undefined, count = BARS): number[] {
  if (!waveform?.length) {
    // A gentle made-up shape for audio files recorded elsewhere.
    return Array.from({ length: count }, (_, i) => 0.25 + 0.35 * Math.abs(Math.sin(i * 0.7)) * Math.abs(Math.cos(i * 0.23)));
  }
  return Array.from({ length: count }, (_, i) => {
    const start = Math.floor((i * waveform.length) / count);
    const end = Math.max(start + 1, Math.floor(((i + 1) * waveform.length) / count));
    const slice = waveform.slice(start, end);
    return Math.max(...slice);
  });
}

export function Waveform({
  samples,
  progress,
  color,
  dim,
  height = 26,
}: {
  samples: number[];
  progress: number;
  color: string;
  dim: string;
  height?: number;
}) {
  return (
    <View style={[styles.wave, { height }]}>
      {samples.map((v, i) => (
        <View
          key={i}
          style={{
            width: 2.5,
            borderRadius: 1.5,
            height: Math.max(3, v * height),
            backgroundColor: i / samples.length < progress ? color : dim,
          }}
        />
      ))}
    </View>
  );
}

/** An audio message: play button, waveform and time. */
export function VoiceNote({ media, mine, tail }: { media: Media; mine: boolean; tail: boolean }) {
  const theme = useTheme();
  const player = useAudioPlayer(null);
  const status = useAudioPlayerStatus(player);
  const loaded = useRef(false);
  const samples = useMemo(() => bars(media.waveform), [media.waveform]);
  const total = status.duration > 0 ? status.duration * 1000 : (media.duration_ms ?? 0);
  const progress = total > 0 ? Math.min(1, (status.currentTime * 1000) / total) : 0;

  useEffect(() => {
    if (status.didJustFinish) {
      void player.seekTo(0);
      player.pause();
    }
  }, [status.didJustFinish, player]);

  const toggle = async () => {
    if (status.playing) return player.pause();
    await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false }).catch(() => {});
    if (!loaded.current) {
      player.replace({ uri: media.url });
      loaded.current = true;
    }
    player.play();
  };

  const fg = mine ? theme.sentText : theme.receivedText;
  const dim = mine ? "#FFFFFF66" : theme.dark ? "#FFFFFF55" : "#00000040";
  return (
    <Bubble color={mine ? theme.sentBubble : theme.receivedBubble} mine={mine} tail={tail} style={styles.bubble}>
      <Pressable
        onPress={() => void toggle()}
        hitSlop={10}
        style={styles.button}
        accessibilityRole="button"
        accessibilityLabel={status.playing ? "Pause audio message" : "Play audio message"}
      >
        <Icon name={status.playing ? "pause" : "play"} size={20} color={fg} />
      </Pressable>
      <Waveform samples={samples} progress={progress} color={fg} dim={dim} />
      <Text style={[styles.time, { color: fg }]}>
        {formatDuration(status.playing || status.currentTime > 0 ? status.currentTime * 1000 : total)}
      </Text>
    </Bubble>
  );
}

const styles = StyleSheet.create({
  bubble: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 8, paddingRight: 14 },
  button: { width: 24, alignItems: "center" },
  wave: { flexDirection: "row", alignItems: "center", gap: 1.6 },
  time: { fontSize: 13, fontVariant: ["tabular-nums"], minWidth: 30 },
});
