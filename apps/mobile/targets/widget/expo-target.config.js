/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = (config) => ({
  type: "widget",
  name: "ChatboxWidget",
  bundleIdentifier: ".widget",
  deploymentTarget: "17.0",
  icon: "../../assets/images/icon.png",
  colors: {
    $accent: { light: "#007AFF", dark: "#0A84FF" },
    $widgetBackground: { light: "#FFFFFF", dark: "#1C1C1E" },
    agentTop: "#7D7AFF",
    agentBottom: "#5E5CE6",
    personTop: { light: "#A5ABB9", dark: "#6C6C70" },
    personBottom: { light: "#858994", dark: "#48484A" },
  },
  // The app writes the widget's data to this shared App Group.
  entitlements: {
    "com.apple.security.application-groups": config.ios.entitlements["com.apple.security.application-groups"],
  },
});
