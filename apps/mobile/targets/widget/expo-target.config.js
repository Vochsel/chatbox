/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = (config) => ({
  type: "widget",
  name: "ChatboxWidget",
  bundleIdentifier: ".widget",
  deploymentTarget: "17.0",
  icon: "../../assets/images/icon.png",
  colors: {
    $accent: { color: "#007AFF", darkColor: "#0A84FF" },
    $widgetBackground: { color: "#FFFFFF", darkColor: "#1C1C1E" },
    agentTop: "#7D7AFF",
    agentBottom: "#5E5CE6",
    personTop: { color: "#A5ABB9", darkColor: "#6C6C70" },
    personBottom: { color: "#858994", darkColor: "#48484A" },
  },
  // The app writes the widget's data to this shared App Group.
  entitlements: {
    "com.apple.security.application-groups": config.ios.entitlements["com.apple.security.application-groups"],
  },
});
