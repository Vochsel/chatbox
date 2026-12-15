import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from "expo-glass-effect";
import type { ReactNode } from "react";
import { Platform, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { useTheme } from "../theme";
import { Icon, type IconName } from "./Icon";

/** True on iOS 26 and later, where controls float as glass. */
export const hasGlass = Platform.OS === "ios" && isLiquidGlassAvailable() && isGlassEffectAPIAvailable();

/** A floating surface: system glass where there is some, a soft raised card everywhere else. */
export function Glass({
  children,
  style,
  interactive = false,
  tint,
}: {
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Reacts to touch, like the system's own glass buttons. */
  interactive?: boolean;
  tint?: string;
}) {
  const theme = useTheme();
  if (hasGlass) {
    return (
      <GlassView glassEffectStyle="regular" isInteractive={interactive} tintColor={tint} style={style}>
        {children}
      </GlassView>
    );
  }
  return (
    <View style={[styles.raised, { backgroundColor: tint ?? theme.raised, borderColor: theme.raisedBorder }, style]}>{children}</View>
  );
}

export const CONTROL = 44;

/** A round glass button, the size of the ones in the navigation bar. */
export function GlassButton({
  icon,
  onPress,
  label,
  size = CONTROL,
  iconSize = 20,
  color,
  tint,
  disabled,
  style,
  children,
}: {
  icon: IconName;
  onPress: () => void;
  label: string;
  size?: number;
  iconSize?: number;
  color?: string;
  tint?: string;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  /** Shown after the icon; the button widens to fit. */
  children?: ReactNode;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[{ opacity: disabled ? 0.4 : 1 }, style]}
    >
      <Glass interactive tint={tint} style={[styles.button, { minWidth: size, height: size, borderRadius: size / 2 }]}>
        <Icon name={icon} size={iconSize} color={color ?? theme.label} weight="medium" />
        {children}
      </Glass>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  raised: {
    borderWidth: StyleSheet.hairlineWidth,
    shadowColor: "#000",
    shadowOpacity: 0.12,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
  button: { flexDirection: "row", alignItems: "center", justifyContent: "center" },
});
