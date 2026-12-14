import { Image } from "expo-image";
import { router, useLocalSearchParams } from "expo-router";
import * as Sharing from "expo-sharing";
import { useVideoPlayer, VideoView } from "expo-video";
import { File, Paths } from "expo-file-system";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "../components/Icon";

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
      <View style={[styles.bar, { top: insets.top + 8 }]}>
        <Pressable onPress={() => router.back()} style={styles.button} accessibilityLabel="Close" hitSlop={8}>
          <Icon name="close" size={18} color="#FFFFFF" weight="semibold" />
        </Pressable>
        <Pressable onPress={() => void share().catch(() => {})} style={styles.button} accessibilityLabel="Share" hitSlop={8}>
          <Icon name="share" size={18} color="#FFFFFF" weight="semibold" />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: "#000" },
  bar: { position: "absolute", left: 16, right: 16, flexDirection: "row", justifyContent: "space-between" },
  button: { width: 36, height: 36, borderRadius: 18, backgroundColor: "#FFFFFF2E", alignItems: "center", justifyContent: "center" },
});
