import { useVideoPlayer, VideoView } from "expo-video";
import type { ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

// Browsers draw a video's first frame from a paused <video> element cheaply,
// and expo-video can't make thumbnails on the web, so use the element itself.
export function VideoPoster({ uri, style, children }: { uri: string; style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  const player = useVideoPlayer(uri, (p) => {
    p.muted = true;
  });
  return (
    <View style={[styles.box, style]}>
      <VideoView
        player={player}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        nativeControls={false}
        pointerEvents="none"
      />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { backgroundColor: "#000", alignItems: "center", justifyContent: "center", overflow: "hidden" },
});
