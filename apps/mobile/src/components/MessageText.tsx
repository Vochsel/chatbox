import * as WebBrowser from "expo-web-browser";
import { StyleSheet, Text } from "react-native";
import { textParts } from "../lib/format";
import { metrics } from "../theme";

/** Message text with tappable links and bold @mentions. */
export function MessageText({ text, color, big }: { text: string; color: string; big?: boolean }) {
  if (big) return <Text style={styles.big}>{text}</Text>;
  return (
    <Text style={[styles.text, { color }]} selectable={false}>
      {textParts(text).map((part, i) =>
        part.kind === "url" ? (
          <Text
            key={i}
            style={styles.link}
            onPress={() => void WebBrowser.openBrowserAsync(part.text).catch(() => {})}
            suppressHighlighting
          >
            {part.text}
          </Text>
        ) : part.kind === "mention" ? (
          <Text key={i} style={styles.mention}>
            {part.text}
          </Text>
        ) : (
          part.text
        ),
      )}
    </Text>
  );
}

const styles = StyleSheet.create({
  text: { fontSize: metrics.bubbleFont, lineHeight: metrics.bubbleLineHeight, letterSpacing: -0.4 },
  link: { textDecorationLine: "underline" },
  mention: { fontWeight: "600" },
  big: { fontSize: 50, lineHeight: 60 },
});
