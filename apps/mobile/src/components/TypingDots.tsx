import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import { useTheme } from "../theme";

function Dot({ delay, color }: { delay: number; color: string }) {
  const value = useSharedValue(0);
  useEffect(() => {
    value.value = withDelay(
      delay,
      withRepeat(withSequence(withTiming(1, { duration: 360 }), withTiming(0, { duration: 360 })), -1),
    );
  }, [delay, value]);
  const style = useAnimatedStyle(() => ({
    opacity: 0.35 + value.value * 0.55,
    transform: [{ translateY: -value.value * 1.5 }],
  }));
  return <Animated.View style={[styles.dot, { backgroundColor: color }, style]} />;
}

/** Three pulsing dots, inside a bubble with the little trailing circles. */
export function TypingBubble() {
  const theme = useTheme();
  const dot = theme.dark ? "#8E8E93" : "#8E8E93";
  return (
    <View style={styles.wrap}>
      <View style={[styles.bubble, { backgroundColor: theme.receivedBubble }]}>
        <Dot delay={0} color={dot} />
        <Dot delay={180} color={dot} />
        <Dot delay={360} color={dot} />
      </View>
      <View style={[styles.big, { backgroundColor: theme.receivedBubble }]} />
      <View style={[styles.small, { backgroundColor: theme.receivedBubble }]} />
    </View>
  );
}

/** Just the dots, for a streaming message that has no text yet. */
export function Dots() {
  return (
    <View style={styles.inline}>
      <Dot delay={0} color="#8E8E93" />
      <Dot delay={180} color="#8E8E93" />
      <Dot delay={360} color="#8E8E93" />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { width: 70, height: 44, justifyContent: "flex-start" },
  bubble: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    width: 62,
    height: 36,
    borderRadius: 18,
  },
  inline: { flexDirection: "row", alignItems: "center", gap: 4, height: 22, paddingHorizontal: 4 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  big: { position: "absolute", left: 1, bottom: 5, width: 12, height: 12, borderRadius: 6 },
  small: { position: "absolute", left: -4, bottom: 0, width: 6, height: 6, borderRadius: 3 },
});
