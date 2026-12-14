import { Image } from "expo-image";
import type { ReactNode } from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { useVideoPoster } from "../lib/videoPosters";

/** A video's first frame on black, with anything passed as children drawn on top. */
export function VideoPoster({ uri, style, children }: { uri: string; style?: StyleProp<ViewStyle>; children?: ReactNode }) {
  const poster = useVideoPoster(uri);
  return (
    <View style={[styles.box, style]}>
      {poster ? <Image source={poster} style={StyleSheet.absoluteFill} contentFit="cover" transition={120} /> : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { backgroundColor: "#000", alignItems: "center", justifyContent: "center", overflow: "hidden" },
});
