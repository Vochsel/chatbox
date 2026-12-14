import * as Device from "expo-device";
import { Redirect, router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, ApiError } from "../lib/api";
import { formatPhone } from "../lib/format";
import { saveSession } from "../lib/session";
import { useTheme } from "../theme";

const LENGTH = 6;

export default function Verify() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { phone, dev } = useLocalSearchParams<{ phone: string; dev?: string }>();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [devCode, setDevCode] = useState(dev || null);
  const [wait, setWait] = useState(30);
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);

  useEffect(() => {
    const id = setInterval(() => setWait((w) => Math.max(0, w - 1)), 1000);
    return () => clearInterval(id);
  }, []);

  if (!phone) return <Redirect href="/sign-in" />;

  const verify = async (value: string) => {
    setBusy(true);
    setError(null);
    try {
      const session = await api.auth.verify(phone, value, Device.deviceName ?? Device.modelName ?? Platform.OS);
      await saveSession(session);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Something went wrong. Try again.");
      setCode("");
    } finally {
      setBusy(false);
    }
  };

  const change = (value: string) => {
    const digits = value.replace(/\D/g, "").slice(0, LENGTH);
    setCode(digits);
    if (digits.length === LENGTH) void verify(digits);
  };

  const resend = async () => {
    try {
      const result = await api.auth.start(phone);
      setWait(Math.max(30, result.retry_after));
      setDevCode(result.dev_code ?? null);
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't send a new code.");
    }
  };

  return (
    <View style={[styles.screen, { backgroundColor: theme.background, paddingTop: insets.top + 64 }]}>
      <Text style={[styles.title, { color: theme.label }]}>Enter Code</Text>
      <Text style={[styles.subtitle, { color: theme.secondaryLabel }]}>
        We sent a code to {formatPhone(phone)}.{" "}
        <Text style={{ color: theme.accent }} onPress={() => router.back()}>
          Wrong number?
        </Text>
      </Text>

      <Pressable style={styles.boxes} onPress={() => input.current?.focus()}>
        {Array.from({ length: LENGTH }, (_, i) => {
          const active = i === code.length && !busy;
          return (
            <View
              key={i}
              style={[
                styles.box,
                { backgroundColor: theme.dark ? theme.cell : theme.groupedBackground },
                active && { borderColor: theme.accent, borderWidth: 2 },
              ]}
            >
              <Text style={[styles.digit, { color: theme.label }]}>{code[i] ?? ""}</Text>
            </View>
          );
        })}
        <TextInput
          ref={input}
          value={code}
          onChangeText={change}
          keyboardType="number-pad"
          textContentType="oneTimeCode"
          autoComplete="sms-otp"
          autoFocus
          maxLength={LENGTH}
          editable={!busy}
          style={styles.hidden}
          accessibilityLabel="Verification code"
        />
      </Pressable>

      {error ? <Text style={[styles.error, { color: theme.destructive }]}>{error}</Text> : null}
      {devCode ? (
        <Text style={[styles.dev, { color: theme.secondaryLabel }]}>Development code: {devCode}</Text>
      ) : null}

      <Pressable onPress={() => void resend()} disabled={wait > 0} style={styles.resend}>
        <Text style={{ color: wait > 0 ? theme.tertiaryLabel : theme.accent, fontSize: 16 }}>
          {wait > 0 ? `Send a new code in 0:${String(wait).padStart(2, "0")}` : "Send a new code"}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, paddingHorizontal: 24, alignItems: "center" },
  title: { fontSize: 28, fontWeight: "700" },
  subtitle: { fontSize: 16, textAlign: "center", marginTop: 10, lineHeight: 22 },
  boxes: { flexDirection: "row", gap: 9, marginTop: 34 },
  box: { width: 46, height: 56, borderRadius: 12, alignItems: "center", justifyContent: "center", borderWidth: 0 },
  digit: { fontSize: 26, fontWeight: "600" },
  hidden: { position: "absolute", opacity: 0, width: 1, height: 1 },
  error: { marginTop: 16, fontSize: 15, textAlign: "center" },
  dev: { marginTop: 16, fontSize: 14 },
  resend: { marginTop: 28, padding: 8 },
});
