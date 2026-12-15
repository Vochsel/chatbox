import { type ReactNode } from "react";
import { Pressable, StyleSheet, Switch, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { useTheme } from "../theme";
import { hasGlass } from "./Glass";
import { Icon, type IconName } from "./Icon";

/** Inset grouped list sections, like Settings. */
export function Section({
  header,
  footer,
  children,
  style,
}: {
  header?: string;
  footer?: ReactNode;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const theme = useTheme();
  const rows = (Array.isArray(children) ? children : [children]).flat().filter(Boolean);
  return (
    <View style={[styles.section, style]}>
      {header ? <Text style={[styles.header, { color: theme.secondaryLabel }]}>{header}</Text> : null}
      <View style={[styles.card, { backgroundColor: theme.cell }]}>
        {rows.map((row, i) => (
          <View key={i}>
            {row}
            {i < rows.length - 1 ? (
              <View style={[styles.separator, { backgroundColor: theme.separator }]} />
            ) : null}
          </View>
        ))}
      </View>
      {typeof footer === "string" ? (
        <Text style={[styles.footer, { color: theme.secondaryLabel }]}>{footer}</Text>
      ) : (
        footer
      )}
    </View>
  );
}

export function Row({
  label,
  value,
  icon,
  iconColor,
  onPress,
  chevron,
  destructive,
  accent,
  toggle,
  onToggle,
  left,
  right,
  subtitle,
  disabled,
}: {
  label: string;
  value?: string;
  icon?: IconName;
  iconColor?: string;
  onPress?: () => void;
  chevron?: boolean;
  destructive?: boolean;
  accent?: boolean;
  toggle?: boolean;
  onToggle?: (value: boolean) => void;
  left?: ReactNode;
  right?: ReactNode;
  subtitle?: string;
  disabled?: boolean;
}) {
  const theme = useTheme();
  const color = destructive ? theme.destructive : accent ? theme.accent : theme.label;
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress || disabled}
      // A switch is its own control, so the row mustn't swallow it.
      accessible={toggle === undefined}
      accessibilityRole={onPress ? "button" : undefined}
      style={({ pressed }) => [styles.row, { backgroundColor: pressed ? theme.cellPressed : "transparent" }]}
    >
      {left}
      {icon ? (
        <View style={[styles.iconTile, { backgroundColor: iconColor ?? theme.accent }]}>
          <Icon name={icon} size={17} color="#FFFFFF" />
        </View>
      ) : null}
      <View style={styles.labels}>
        <Text style={[styles.label, { color, opacity: disabled ? 0.4 : 1 }]} numberOfLines={1}>
          {label}
        </Text>
        {subtitle ? (
          <Text style={[styles.subtitle, { color: theme.secondaryLabel }]} numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {value ? (
        <Text style={[styles.value, { color: theme.secondaryLabel }]} numberOfLines={1}>
          {value}
        </Text>
      ) : null}
      {right}
      {toggle !== undefined ? (
        <Switch
          value={toggle}
          onValueChange={onToggle}
          trackColor={{ true: theme.success }}
          disabled={disabled}
          accessibilityLabel={label}
          style={hasGlass ? styles.glassSwitch : undefined}
        />
      ) : null}
      {chevron ? <Icon name="chevronRight" size={14} color={theme.tertiaryLabel} weight="semibold" /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  section: { marginHorizontal: 16, marginTop: 22 },
  header: { fontSize: 16, fontWeight: "600", marginLeft: 18, marginBottom: 8 },
  footer: { fontSize: 13, marginHorizontal: 18, marginTop: 8, lineHeight: 18 },
  card: { borderRadius: 26, overflow: "hidden" },
  separator: { height: StyleSheet.hairlineWidth, marginHorizontal: 18 },
  row: { minHeight: 52, flexDirection: "row", alignItems: "center", paddingHorizontal: 18, paddingVertical: 8, gap: 12 },
  // iOS 26 draws its switch at the top of a frame sized for the old one.
  glassSwitch: { transform: [{ translateY: 4 }] },
  iconTile: { width: 29, height: 29, borderRadius: 7, alignItems: "center", justifyContent: "center" },
  labels: { flex: 1 },
  label: { fontSize: 17 },
  subtitle: { fontSize: 13, marginTop: 2 },
  value: { fontSize: 17, maxWidth: "55%" },
});
