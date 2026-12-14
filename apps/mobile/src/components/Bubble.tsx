import type { ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import Svg, { Path } from "react-native-svg";
import { metrics } from "../theme";

/**
 * A chat bubble. The last bubble in a run gets a tail: a flat-bottomed curl
 * that sticks out of the bottom corner on the sender's side.
 */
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
        tail && (mine ? { borderBottomRightRadius: 6 } : { borderBottomLeftRadius: 6 }),
        style,
      ]}
    >
      {tail ? <Tail color={color} mine={mine} /> : null}
      {children}
    </View>
  );
}

export function Tail({ color, mine }: { color: string; mine: boolean }) {
  return (
    <Svg
      width={20}
      height={20}
      viewBox="0 0 20 20"
      style={[styles.tail, mine ? { right: -6 } : { left: -6, transform: [{ scaleX: -1 }] }]}
      pointerEvents="none"
    >
      <Path d="M0 0 H14 V5 C14 12.5 15.6 17.4 20 20 H0 Z" fill={color} />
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
  tail: { position: "absolute", bottom: 0 },
});
