import { ActivityIndicator, Pressable, StyleSheet, Text, type StyleProp, type ViewStyle } from "react-native";
import { useTheme } from "../theme";

export function Button({
  title,
  onPress,
  disabled,
  loading,
  variant = "filled",
  style,
}: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  variant?: "filled" | "plain" | "tinted";
  style?: StyleProp<ViewStyle>;
}) {
  const theme = useTheme();
  const filled = variant === "filled";
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        styles.button,
        filled && { backgroundColor: theme.accent },
        variant === "tinted" && { backgroundColor: theme.fill },
        { opacity: disabled ? 0.4 : pressed ? 0.75 : 1 },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={filled ? "#FFFFFF" : theme.accent} />
      ) : (
        <Text style={[styles.title, { color: filled ? "#FFFFFF" : theme.accent }]}>{title}</Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { height: 50, borderRadius: 14, alignItems: "center", justifyContent: "center", paddingHorizontal: 20 },
  title: { fontSize: 17, fontWeight: "600" },
});
