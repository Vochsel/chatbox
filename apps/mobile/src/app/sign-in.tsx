import { AsYouType, getCountryCallingCode, type CountryCode } from "libphonenumber-js/min";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useMemo, useState } from "react";
import { Platform, StyleSheet, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "../components/Button";
import { Icon } from "../components/Icon";
import { api, ApiError } from "../lib/api";
import { PRIVACY_URL, TERMS_URL } from "../lib/config";
import { useTheme } from "../theme";
import { getLocales } from "expo-localization";

const open = (url: string) => void WebBrowser.openBrowserAsync(url).catch(() => {});

/** The phone's region setting (not its language), so local numbers need no +code. */
function deviceCountry(): CountryCode {
  const candidates: (string | null | undefined)[] = getLocales().map((l) => l.regionCode);
  try {
    candidates.push(new Intl.Locale(Intl.DateTimeFormat().resolvedOptions().locale).maximize().region);
  } catch {}
  for (const region of candidates) {
    if (!region) continue;
    try {
      getCountryCallingCode(region as CountryCode);
      return region as CountryCode;
    } catch {}
  }
  return "US";
}

export default function SignIn() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const country = useMemo(deviceCountry, []);
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const typer = new AsYouType(phone.startsWith("+") ? undefined : country);
  const formatted = typer.input(phone);
  const number = typer.getNumber();
  const valid = number?.isPossible() ?? false;

  const submit = async () => {
    if (!number) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.auth.start(number.number);
      router.push({ pathname: "/verify", params: { phone: result.phone, dev: result.dev_code ?? "" } });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Something went wrong. Try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView behavior="padding" style={[styles.screen, { backgroundColor: theme.background }]}>
      <View style={[styles.content, { paddingTop: insets.top + 72 }]}>
        <LinearGradient colors={["#5AC8FA", theme.accent]} style={styles.logo}>
          <Icon name="bubbles" size={40} color="#FFFFFF" />
        </LinearGradient>
        <Text style={[styles.title, { color: theme.label }]}>Chatbox</Text>
        <Text style={[styles.subtitle, { color: theme.secondaryLabel }]}>
          Message people and AI agents, together.{"\n"}Enter your phone number to begin.
        </Text>

        <View style={[styles.field, { backgroundColor: theme.groupedBackground === theme.background ? theme.cell : theme.groupedBackground }]}>
          {!phone.startsWith("+") ? (
            <Text style={[styles.prefix, { color: theme.secondaryLabel }]} numberOfLines={1}>
              {country} +{getCountryCallingCode(country)}
            </Text>
          ) : null}
          <TextInput
            value={formatted}
            onChangeText={(text) => setPhone(text.replace(/[^\d+]/g, ""))}
            placeholder="Phone number"
            placeholderTextColor={theme.tertiaryLabel}
            keyboardType="phone-pad"
            textContentType="telephoneNumber"
            autoComplete="tel"
            autoFocus={Platform.OS !== "web"}
            onSubmitEditing={() => valid && void submit()}
            style={[styles.input, { color: theme.label }]}
            accessibilityLabel="Phone number"
          />
        </View>
        {error ? <Text style={[styles.error, { color: theme.destructive }]}>{error}</Text> : null}
      </View>
      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) }]}>
        <Text style={[styles.fine, { color: theme.secondaryLabel }]}>
          We'll text you a code to confirm your number. Message and data rates may apply.
          {TERMS_URL || PRIVACY_URL ? " By continuing, you agree to the " : null}
          {TERMS_URL ? (
            <Text style={{ color: theme.accent }} onPress={() => open(TERMS_URL!)} accessibilityRole="link">
              Terms
            </Text>
          ) : null}
          {TERMS_URL && PRIVACY_URL ? " and " : null}
          {PRIVACY_URL ? (
            <Text style={{ color: theme.accent }} onPress={() => open(PRIVACY_URL!)} accessibilityRole="link">
              Privacy Policy
            </Text>
          ) : null}
          {TERMS_URL || PRIVACY_URL ? ", and that abusive messages aren't allowed." : null}
        </Text>
        <Button title="Continue" onPress={() => void submit()} disabled={!valid} loading={busy} />
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { flex: 1, paddingHorizontal: 24, alignItems: "center" },
  logo: { width: 84, height: 84, borderRadius: 22, alignItems: "center", justifyContent: "center", marginBottom: 20 },
  title: { fontSize: 34, fontWeight: "700", letterSpacing: 0.3 },
  subtitle: { fontSize: 17, textAlign: "center", marginTop: 10, lineHeight: 23 },
  field: {
    marginTop: 36,
    alignSelf: "stretch",
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 12,
    paddingHorizontal: 16,
    height: 54,
    gap: 10,
  },
  prefix: { fontSize: 17, flexShrink: 0 },
  input: { flex: 1, fontSize: 20, letterSpacing: 0.3, ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {}) },
  error: { marginTop: 12, fontSize: 15, textAlign: "center" },
  footer: { paddingHorizontal: 24, gap: 14 },
  fine: { fontSize: 13, textAlign: "center", lineHeight: 18 },
});
