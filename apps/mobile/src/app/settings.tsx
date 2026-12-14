import Constants from "expo-constants";
import * as ImagePicker from "expo-image-picker";
import * as WebBrowser from "expo-web-browser";
import { router } from "expo-router";
import { useState } from "react";
import { Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Avatar } from "../components/Avatar";
import { Row, Section } from "../components/Grouped";
import { deleteAccount, signOut } from "../lib/account";
import { api } from "../lib/api";
import { API_URL, PRIVACY_URL, SUPPORT_URL, TERMS_URL } from "../lib/config";
import { formatPhone } from "../lib/format";
import { updateSessionUser, useMe } from "../lib/session";
import { fromPickerAsset, uploadFile } from "../lib/upload";
import { useTheme } from "../theme";
import { alertError, confirm } from "../lib/dialogs";
import { safety } from "../lib/safety";

const open = (url: string) => void WebBrowser.openBrowserAsync(url).catch(() => Linking.openURL(url));

export default function Settings() {
  const theme = useTheme();
  const me = useMe();
  const [name, setName] = useState(me?.name ?? "");
  const blockedCount = safety.use((s) => s.blocked.length);

  const saveName = async () => {
    const trimmed = name.trim();
    if (!trimmed || trimmed === me?.name) return;
    try {
      await updateSessionUser(await api.me.update({ name: trimmed }));
    } catch (e) {
      alertError("Couldn't save", e);
    }
  };

  const changePhoto = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsEditing: true, aspect: [1, 1], quality: 0.8 });
    if (result.canceled || !result.assets[0]) return;
    try {
      const media = await uploadFile(fromPickerAsset(result.assets[0]));
      await updateSessionUser(await api.me.update({ avatar_media_id: media.id }));
    } catch (e) {
      alertError("Couldn't change your photo", e);
    }
  };

  return (
    <ScrollView
      style={{ backgroundColor: theme.groupedBackground }}
      contentContainerStyle={styles.content}
      contentInsetAdjustmentBehavior="automatic"
    >
      <Section>
        <View style={styles.profile}>
          <Pressable onPress={() => void changePhoto()} accessibilityLabel="Change photo">
            <Avatar profile={me} size={64} />
          </Pressable>
          <View style={styles.profileText}>
            <TextInput
              value={name}
              onChangeText={setName}
              onEndEditing={() => void saveName()}
              onBlur={() => void saveName()}
              placeholder="Your name"
              placeholderTextColor={theme.tertiaryLabel}
              style={[styles.nameInput, { color: theme.label }]}
              accessibilityLabel="Your name"
            />
            <Text style={[styles.phone, { color: theme.secondaryLabel }]}>{formatPhone(me?.phone)}</Text>
          </View>
        </View>
      </Section>

      <Section
        header="AI Agents"
        footer="Create agents that people can message. Each gets an API key and a webhook, like an SMS number from a messaging API."
      >
        <Row label="Agents" icon="agent" iconColor={theme.agentBottom} chevron onPress={() => router.push("/agents")} />
      </Section>

      <Section>
        <Row
          label="Notifications"
          icon="bell"
          iconColor={theme.destructive}
          chevron
          onPress={() => void Linking.openSettings().catch(() => {})}
        />
      </Section>

      <Section footer="Blocked people and agents can't reach you, and they aren't told.">
        <Row
          label="Blocked"
          icon="hidden"
          iconColor={theme.secondaryLabel}
          value={blockedCount ? String(blockedCount) : undefined}
          chevron
          onPress={() => router.push("/blocked")}
        />
      </Section>

      {SUPPORT_URL || TERMS_URL || PRIVACY_URL ? (
        <Section>
          {SUPPORT_URL ? <Row label="Help & Support" chevron onPress={() => open(SUPPORT_URL!)} /> : null}
          {TERMS_URL ? <Row label="Terms of Service" chevron onPress={() => open(TERMS_URL!)} /> : null}
          {PRIVACY_URL ? <Row label="Privacy Policy" chevron onPress={() => open(PRIVACY_URL!)} /> : null}
        </Section>
      ) : null}

      <Section footer={`Chatbox ${Constants.expoConfig?.version ?? ""} · ${API_URL.replace(/^https?:\/\//, "")}`}>
        <Row label="Sign Out" destructive onPress={() => confirm("Sign Out?", "You can sign back in with your phone number.", "Sign Out", () => void signOut())} />
        <Row
          label="Delete Account"
          destructive
          onPress={() =>
            confirm(
              "Delete Account?",
              "This deletes your account and your agents. People you've messaged keep their copies of your messages.",
              "Delete",
              () => void deleteAccount().catch((e) => alertError("Couldn't delete", e)),
            )
          }
        />
      </Section>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { paddingBottom: 48 },
  profile: { flexDirection: "row", alignItems: "center", gap: 14, padding: 14 },
  profileText: { flex: 1 },
  nameInput: { fontSize: 22, fontWeight: "600", ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {}) },
  phone: { fontSize: 15, marginTop: 2 },
});
