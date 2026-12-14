import Constants from "expo-constants";
import * as ImagePicker from "expo-image-picker";
import { router } from "expo-router";
import { useState } from "react";
import { Alert, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { Avatar } from "../components/Avatar";
import { Row, Section } from "../components/Grouped";
import { deleteAccount, signOut } from "../lib/account";
import { api, ApiError } from "../lib/api";
import { API_URL } from "../lib/config";
import { formatPhone } from "../lib/format";
import { updateSessionUser, useMe } from "../lib/session";
import { fromPickerAsset, uploadFile } from "../lib/upload";
import { useTheme } from "../theme";

function confirm(title: string, message: string, action: string, run: () => void) {
  if (Platform.OS === "web") {
    if (globalThis.confirm?.(`${title}\n\n${message}`)) run();
    return;
  }
  Alert.alert(title, message, [
    { text: "Cancel", style: "cancel" },
    { text: action, style: "destructive", onPress: run },
  ]);
}

export default function Settings() {
  const theme = useTheme();
  const me = useMe();
  const [name, setName] = useState(me?.name ?? "");

  const saveName = async () => {
    const trimmed = name.trim();
    if (!trimmed || trimmed === me?.name) return;
    try {
      await updateSessionUser(await api.me.update({ name: trimmed }));
    } catch (e) {
      Alert.alert("Couldn't save", e instanceof ApiError ? e.message : String(e));
    }
  };

  const changePhoto = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsEditing: true, aspect: [1, 1], quality: 0.8 });
    if (result.canceled || !result.assets[0]) return;
    try {
      const media = await uploadFile(fromPickerAsset(result.assets[0]));
      await updateSessionUser(await api.me.update({ avatar_media_id: media.id }));
    } catch (e) {
      Alert.alert("Couldn't change your photo", e instanceof ApiError ? e.message : String(e));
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
              () => void deleteAccount().catch((e) => Alert.alert("Couldn't delete", e instanceof ApiError ? e.message : String(e))),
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
