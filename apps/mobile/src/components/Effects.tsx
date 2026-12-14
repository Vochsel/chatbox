import type { MessageEffect } from "@chatbox/protocol";
import { useEffect, useMemo, useRef } from "react";
import { StyleSheet, Text, View, useWindowDimensions } from "react-native";
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";

export const BUBBLE_EFFECTS: { effect: MessageEffect; label: string }[] = [
  { effect: "slam", label: "Slam" },
  { effect: "loud", label: "Loud" },
  { effect: "gentle", label: "Gentle" },
  { effect: "invisible_ink", label: "Invisible Ink" },
];

export const SCREEN_EFFECTS: { effect: MessageEffect; label: string; emoji: string }[] = [
  { effect: "echo", label: "Echo", emoji: "🔁" },
  { effect: "spotlight", label: "Spotlight", emoji: "🔦" },
  { effect: "balloons", label: "Balloons", emoji: "🎈" },
  { effect: "confetti", label: "Confetti", emoji: "🎊" },
  { effect: "love", label: "Love", emoji: "❤️" },
  { effect: "lasers", label: "Lasers", emoji: "🌈" },
  { effect: "fireworks", label: "Fireworks", emoji: "🎆" },
  { effect: "celebration", label: "Celebration", emoji: "✨" },
];

export const isScreenEffect = (effect: MessageEffect | null | undefined) =>
  !!effect && SCREEN_EFFECTS.some((e) => e.effect === effect);

/** The one-time animation of a bubble sent with slam, loud or gentle. */
export function useBubbleEffect(effect: MessageEffect | undefined, mine: boolean, onDone: () => void) {
  const scale = useSharedValue(1);
  const opacity = useSharedValue(1);
  const shift = useSharedValue(0);

  useEffect(() => {
    if (!effect || isScreenEffect(effect) || effect === "invisible_ink") {
      if (effect) onDone();
      return;
    }
    const finish = () => onDone();
    if (effect === "slam") {
      scale.value = 2.6;
      opacity.value = 0;
      opacity.value = withTiming(1, { duration: 120 });
      scale.value = withSpring(1, { damping: 9, stiffness: 220 }, () => runOnJS(finish)());
    } else if (effect === "loud") {
      scale.value = withSequence(
        withTiming(1.7, { duration: 220 }),
        withDelay(500, withSpring(1, { damping: 10 }, () => runOnJS(finish)())),
      );
      shift.value = withSequence(
        withTiming(-4, { duration: 50 }),
        withTiming(4, { duration: 50 }),
        withTiming(-4, { duration: 50 }),
        withTiming(4, { duration: 50 }),
        withTiming(0, { duration: 50 }),
      );
    } else if (effect === "gentle") {
      scale.value = 0.55;
      opacity.value = 0.5;
      opacity.value = withTiming(1, { duration: 1400 });
      scale.value = withDelay(250, withTiming(1, { duration: 1400, easing: Easing.out(Easing.cubic) }, () => runOnJS(finish)()));
    }
    // Runs once per fresh effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effect]);

  return useAnimatedStyle(() => ({
    opacity: opacity.value,
    transform: [{ translateX: shift.value }, { scale: scale.value }],
    transformOrigin: mine ? "right bottom" : "left bottom",
  }));
}

function Particle({
  emoji,
  fromX,
  fromY,
  toX,
  toY,
  delay,
  duration,
  size,
  spin,
}: {
  emoji: string;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  delay: number;
  duration: number;
  size: number;
  spin: number;
}) {
  const t = useSharedValue(0);
  useEffect(() => {
    t.value = withDelay(delay, withTiming(1, { duration, easing: Easing.inOut(Easing.quad) }));
  }, [delay, duration, t]);
  const style = useAnimatedStyle(() => ({
    opacity: t.value === 0 ? 0 : t.value > 0.85 ? (1 - t.value) / 0.15 : 1,
    transform: [
      { translateX: fromX + (toX - fromX) * t.value },
      { translateY: fromY + (toY - fromY) * t.value },
      { rotate: `${spin * t.value}deg` },
    ],
  }));
  return <Animated.Text style={[styles.particle, { fontSize: size }, style]}>{emoji}</Animated.Text>;
}

function rand(seed: number) {
  const x = Math.sin(seed * 9301 + 49297) * 233280;
  return x - Math.floor(x);
}

/** Full-screen effects: balloons, confetti, hearts, fireworks and friends. */
export function ScreenEffect({ effect, text, onDone }: { effect: MessageEffect; text?: string | null; onDone: () => void }) {
  const { width, height } = useWindowDimensions();
  const total = 3200;
  // The parent re-renders while this plays (typing, new messages): don't restart the timer.
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const id = setTimeout(() => done.current(), total);
    return () => clearTimeout(id);
  }, []);

  const particles = useMemo(() => {
    const list: React.ComponentProps<typeof Particle>[] = [];
    const n = (count: number, make: (i: number) => React.ComponentProps<typeof Particle>) => {
      for (let i = 0; i < count; i++) list.push(make(i));
    };
    switch (effect) {
      case "balloons":
        n(14, (i) => ({
          emoji: "🎈",
          fromX: rand(i) * width,
          fromY: height + 60,
          toX: rand(i) * width + (rand(i + 7) - 0.5) * 80,
          toY: -120,
          delay: rand(i + 3) * 900,
          duration: 2200 + rand(i + 5) * 600,
          size: 40 + rand(i + 9) * 24,
          spin: (rand(i + 11) - 0.5) * 30,
        }));
        break;
      case "confetti":
        n(70, (i) => ({
          emoji: ["🟥", "🟦", "🟨", "🟩", "🟪", "🟧"][i % 6]!,
          fromX: rand(i) * width,
          fromY: -40 - rand(i + 1) * 200,
          toX: rand(i) * width + (rand(i + 2) - 0.5) * 120,
          toY: height + 40,
          delay: rand(i + 3) * 1000,
          duration: 1800 + rand(i + 4) * 900,
          size: 8 + rand(i + 5) * 6,
          spin: 360 + rand(i + 6) * 540,
        }));
        break;
      case "love":
        n(1, () => ({
          emoji: "❤️",
          fromX: width / 2 - 70,
          fromY: height * 0.7,
          toX: width / 2 - 70,
          toY: height * 0.25,
          delay: 0,
          duration: 2600,
          size: 140,
          spin: 0,
        }));
        break;
      case "fireworks":
      case "celebration":
        for (let burst = 0; burst < 3; burst++) {
          const cx = width * (0.25 + 0.25 * burst);
          const cy = height * (0.25 + 0.12 * burst);
          n(14, (i) => {
            const angle = (i / 14) * Math.PI * 2;
            return {
              emoji: effect === "fireworks" ? ["✨", "💥", "🎆"][i % 3]! : "✨",
              fromX: cx,
              fromY: cy,
              toX: cx + Math.cos(angle) * 140,
              toY: cy + Math.sin(angle) * 140 + 60,
              delay: burst * 600,
              duration: 1400,
              size: 22,
              spin: 90,
            };
          });
        }
        break;
      case "lasers":
        n(10, (i) => ({
          emoji: "〰️",
          fromX: -80,
          fromY: (height / 10) * i,
          toX: width + 80,
          toY: (height / 10) * (9 - i),
          delay: i * 120,
          duration: 1200,
          size: 46,
          spin: 0,
        }));
        break;
      case "echo":
        n(18, (i) => ({
          emoji: text?.slice(0, 18) || "…",
          fromX: rand(i) * width * 0.6,
          fromY: height + 20,
          toX: rand(i + 1) * width * 0.6,
          toY: -60,
          delay: i * 100,
          duration: 2200,
          size: 15,
          spin: 0,
        }));
        break;
      default:
        break;
    }
    return list;
  }, [effect, width, height, text]);

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {effect === "spotlight" ? <Spotlight /> : null}
      {particles.map((p, i) => (
        <Particle key={i} {...p} />
      ))}
    </View>
  );
}

function Spotlight() {
  const opacity = useSharedValue(0);
  useEffect(() => {
    opacity.value = withSequence(withTiming(0.7, { duration: 400 }), withDelay(2000, withTiming(0, { duration: 600 })));
  }, [opacity]);
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return (
    <Animated.View style={[StyleSheet.absoluteFill, styles.spot, style]}>
      <Text style={styles.spotText}>🔦</Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  particle: { position: "absolute", left: 0, top: 0 },
  spot: { backgroundColor: "#000", alignItems: "center", justifyContent: "flex-start", paddingTop: 80 },
  spotText: { fontSize: 44 },
});
