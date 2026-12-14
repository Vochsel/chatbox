import * as ImagePicker from "expo-image-picker";
import { useState } from "react";
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Avatar } from "../components/Avatar";
import { Button } from "../components/Button";
import { api, ApiError } from "../lib/api";
import { updateSessionUser, useMe } from "../lib/session";
import { fromPickerAsset, uploadFile, type LocalFile } from "../lib/upload";
import { useTheme } from "../theme";

/** First sign-in: a name (and optionally a photo) so others know who's writing. */
export default function Onboarding() {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const me = useMe();
  const [name, setName] = useState(me?.name ?? "");
  const [photo, setPhoto] = useState<LocalFile | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pickPhoto = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsEditing: true, aspect: [1, 1], quality: 0.8 });
    if (!result.canceled && result.assets[0]) setPhoto(fromPickerAsset(result.assets[0]));
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const avatar = photo ? await uploadFile(photo) : null;
      const user = await api.me.update({ name: name.trim(), ...(avatar ? { avatar_media_id: avatar.id } : {}) });
      await updateSessionUser(user);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Couldn't save. Try again.");
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView behavior="padding" style={[styles.screen, { backgroundColor: theme.background }]}>
      <View style={[styles.content, { paddingTop: insets.top + 56 }]}>
        <Text style={[styles.title, { color: theme.label }]}>Your Profile</Text>
        <Text style={[styles.subtitle, { color: theme.secondaryLabel }]}>
          People and agents you message will see your name and photo.
        </Text>
        <Pressable onPress={() => void pickPhoto()} style={styles.avatar}>
          <Avatar profile={me ? { ...me, name: name || me.name } : null} uri={photo?.uri} size={120} />
          <Text style={[styles.photoLabel, { color: theme.accent }]}>{photo ? "Change Photo" : "Add Photo"}</Text>
        </Pressable>
        <TextInput
          value={name}
          onChangeText={setName}
          placeholder="Your name"
          placeholderTextColor={theme.tertiaryLabel}
          autoFocus={Platform.OS !== "web"}
          textContentType="name"
          autoComplete="name"
          maxLength={64}
          onSubmitEditing={() => name.trim() && void save()}
          style={[
            styles.input,
            { color: theme.label, backgroundColor: theme.dark ? theme.cell : theme.groupedBackground },
          ]}
        />
        {error ? <Text style={[styles.error, { color: theme.destructive }]}>{error}</Text> : null}
      </View>
      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 16) }]}>
        <Button title="Continue" onPress={() => void save()} disabled={!name.trim()} loading={busy} />
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { flex: 1, alignItems: "center", paddingHorizontal: 24 },
  title: { fontSize: 28, fontWeight: "700" },
  subtitle: { fontSize: 16, textAlign: "center", marginTop: 8, lineHeight: 22 },
  avatar: { alignItems: "center", marginTop: 32, gap: 10 },
  photoLabel: { fontSize: 16, fontWeight: "500" },
  input: {
    alignSelf: "stretch",
    marginTop: 28,
    height: 52,
    borderRadius: 12,
    paddingHorizontal: 16,
    fontSize: 18,
    textAlign: "center",
    ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {}),
  },
  error: { marginTop: 12, fontSize: 15 },
  footer: { paddingHorizontal: 24 },
});
