import { Image } from "expo-image";
import * as WebBrowser from "expo-web-browser";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { api } from "../lib/api";
import { metrics, useTheme } from "../theme";

type Preview = Awaited<ReturnType<typeof api.unfurl>>;
const cache = new Map<string, Promise<Preview | null>>();

function load(url: string): Promise<Preview | null> {
  let pending = cache.get(url);
  if (!pending) {
    pending = api.unfurl(url).catch(() => null);
    cache.set(url, pending);
  }
  return pending;
}

/** The rich card a link turns into: image, title and site. */
export function LinkPreview({ url, onLongPress }: { url: string; onLongPress?: () => void }) {
  const theme = useTheme();
  const [preview, setPreview] = useState<Preview | null>(null);
  useEffect(() => {
    let live = true;
    void load(url).then((p) => live && setPreview(p));
    return () => {
      live = false;
    };
  }, [url]);

  const host = (() => {
    try {
      return new URL(url).hostname.replace(/^www\./, "");
    } catch {
      return url;
    }
  })();
  return (
    <Pressable
      onPress={() => void WebBrowser.openBrowserAsync(url).catch(() => {})}
      onLongPress={onLongPress}
      delayLongPress={280}
      style={[styles.card, { backgroundColor: theme.receivedBubble }]}
    >
      {preview?.image ? <Image source={{ uri: preview.image }} style={styles.image} contentFit="cover" /> : null}
      <View style={styles.text}>
        <Text style={[styles.title, { color: theme.receivedText }]} numberOfLines={2}>
          {preview?.title ?? host}
        </Text>
        <Text style={[styles.site, { color: theme.secondaryLabel }]} numberOfLines={1}>
          {preview?.site_name ?? host}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { width: 260, borderRadius: metrics.bubbleRadius, overflow: "hidden" },
  image: { width: "100%", aspectRatio: 1.91 },
  text: { paddingHorizontal: 12, paddingVertical: 9 },
  title: { fontSize: 15, fontWeight: "600", lineHeight: 19 },
  site: { fontSize: 13, marginTop: 2 },
});
