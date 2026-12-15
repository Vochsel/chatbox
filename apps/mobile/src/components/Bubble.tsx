import type { ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import Svg, { Path } from "react-native-svg";
import { metrics } from "../theme";

/** A chat bubble. The last bubble in a run gets a tail at the bottom corner on the sender's side. */
export function Bubble({
  color,
  mine,
  tail,
  children,
  style,
}: {
  color: string;
  mine: boolean;
  tail: boolean;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View
      style={[
        styles.bubble,
        { backgroundColor: color },
        style,
      ]}
    >
      {tail ? <Tail color={color} mine={mine} /> : null}
      {children}
    </View>
  );
}

/** Drawn over the bottom corner: a curl that leaves the side, touches the baseline and tucks back under. */
export function Tail({ color, mine }: { color: string; mine: boolean }) {
  return (
    <Svg
      width={16}
      height={22}
      viewBox="0 0 16 22"
      style={[styles.tail, mine ? { right: -8 } : { left: -8, transform: [{ scaleX: -1 }] }]}
      pointerEvents="none"
    >
      <Path d="M8 2 V10 C8 19 13.5 20 13.5 20 H14 C9 21 5 19 1 16 Z" fill={color} />
    </Svg>
  );
}

const styles = StyleSheet.create({
  bubble: {
    borderRadius: metrics.bubbleRadius,
    paddingHorizontal: 12,
    paddingVertical: 7,
    minHeight: 36,
    justifyContent: "center",
  },
  tail: { position: "absolute", bottom: -2 },
});
