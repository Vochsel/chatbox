import { useColorScheme } from "react-native";

/**
 * Every color, size and radius the app uses lives here.
 *
 * The defaults follow the familiar system chat look (blue sent bubbles, gray
 * received ones). If you ship to the App Store, review Guideline 5.2.5: apps
 * may not be confusingly similar to Apple's own. Changing `accent`,
 * `sentBubble` and `bubbleRadius` here is enough to give the app its own look.
 */
const light = {
  dark: false,
  accent: "#007AFF",
  background: "#FFFFFF",
  /** Sheets sit a step above the screen behind them. */
  sheet: "#FFFFFF",
  groupedBackground: "#F2F2F7",
  cell: "#FFFFFF",
  cellPressed: "#E5E5EA",
  fill: "#7676801F",
  secondaryFill: "#78788029",
  label: "#000000",
  secondaryLabel: "#3C3C4399",
  tertiaryLabel: "#3C3C434D",
  separator: "#3C3C434A",
  sentBubble: "#007AFF",
  sentText: "#FFFFFF",
  receivedBubble: "#E9E9EB",
  receivedText: "#000000",
  quoteLine: "#D8D8DC",
  composerBorder: "#C7C7CC",
  composerBackground: "#FFFFFF",
  destructive: "#FF3B30",
  success: "#34C759",
  mute: "#5856D6",
  pin: "#FF9F0A",
  avatarTop: "#A5ABB9",
  avatarBottom: "#858994",
  agentTop: "#7D7AFF",
  agentBottom: "#5E5CE6",
  /** Floating controls where the system has no glass. */
  raised: "#FFFFFFF2",
  raisedBorder: "#3C3C4324",
};

const dark: typeof light = {
  dark: true,
  accent: "#0A84FF",
  background: "#000000",
  sheet: "#1C1C1E",
  groupedBackground: "#000000",
  cell: "#1C1C1E",
  cellPressed: "#2C2C2E",
  fill: "#7676803D",
  secondaryFill: "#78788052",
  label: "#FFFFFF",
  secondaryLabel: "#EBEBF599",
  tertiaryLabel: "#EBEBF54D",
  separator: "#54545899",
  sentBubble: "#0A84FF",
  sentText: "#FFFFFF",
  receivedBubble: "#26252A",
  receivedText: "#FFFFFF",
  quoteLine: "#3A3A3C",
  composerBorder: "#3A3A3C",
  composerBackground: "#000000",
  destructive: "#FF453A",
  success: "#30D158",
  mute: "#5E5CE6",
  pin: "#FF9F0A",
  avatarTop: "#6C6C70",
  avatarBottom: "#48484A",
  agentTop: "#7D7AFF",
  agentBottom: "#5E5CE6",
  raised: "#2C2C2EF2",
  raisedBorder: "#FFFFFF1F",
};

export type Theme = typeof light;

export const metrics = {
  bubbleRadius: 18,
  bubbleMaxWidth: "75%" as const,
  bubbleFont: 17,
  bubbleLineHeight: 22,
  /** Space between bubbles in one run from the same sender. */
  runGap: 2,
  /** Space between runs. */
  groupGap: 10,
  listAvatar: 52,
  chatAvatar: 28,
  hairline: 0.5,
};

export function useTheme(): Theme {
  return useColorScheme() === "dark" ? dark : light;
}

export const themes = { light, dark };
