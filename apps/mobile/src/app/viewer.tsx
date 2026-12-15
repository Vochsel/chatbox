import { Image } from "expo-image";
import { router, useLocalSearchParams } from "expo-router";
import * as Sharing from "expo-sharing";
import { useVideoPlayer, VideoView } from "expo-video";
import { File, Paths } from "expo-file-system";
import { Platform, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { GlassButton } from "../components/Glass";

function VideoPlayer({ url }: { url: string }) {
  const player = useVideoPlayer(url, (p) => {
    p.play();
  });
  return <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="contain" nativeControls allowsPictureInPicture />;
}

/** Full-screen photo or video, with share. */
export default function Viewer() {
  const insets = useSafeAreaInsets();
  const { url, kind, name } = useLocalSearchParams<{ url: string; kind: string; name?: string }>();

  const share = async () => {
    if (Platform.OS === "web") return void globalThis.open?.(url, "_blank");
    const file = await File.downloadFileAsync(url, new File(Paths.cache, name || `chatbox-${Date.now()}`), { idempotent: true });
    await Sharing.shareAsync(file.uri);
  };

  return (
    <View style={styles.screen}>
      {kind === "video" ? (
        <VideoPlayer url={url} />
      ) : (
        <Image source={{ uri: url }} style={StyleSheet.absoluteFill} contentFit="contain" />
      )}
      <View style={[styles.bar, { top: insets.top }]}>
        <GlassButton icon="close" iconSize={18} color="#FFFFFF" label="Close" onPress={() => router.back()} />
        <GlassButton icon="share" iconSize={19} color="#FFFFFF" label="Share" onPress={() => void share().catch(() => {})} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#000" },
  bar: { position: "absolute", left: 16, right: 16, flexDirection: "row", justifyContent: "space-between" },
});
