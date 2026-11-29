import ActionSheet from "@/components/ActionSheet";
import { useTheme } from "@/hooks/useTheme";
import { formatSize } from "@/services/fileService";
import {
    chooseSaveDir,
    deleteReceived,
    getSaveDir,
    listReceived,
    saveReceived,
} from "@/services/receivedFiles";
import type { FileEntry } from "@/types/files";
import { Ionicons } from "@expo/vector-icons";
import type { Directory } from "expo-file-system";
import { File } from "expo-file-system";
import { useCallback, useEffect, useState } from "react";
import {
    ActivityIndicator,
    Alert,
    FlatList,
    Modal,
    Pressable,
    Text,
    View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

type Props = { visible: boolean; onClose: () => void };

export default function ReceivedFiles({ visible, onClose }: Props) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [items, setItems] = useState<FileEntry[]>([]);
  const [saveDir, setSaveDir] = useState<Directory | null>(null);
  const [selected, setSelected] = useState<FileEntry | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = useCallback(() => {
    try {
      setItems(listReceived());
    } catch (e) {
      Alert.alert("Could not read the received files", String(e));
    }
  }, []);

  useEffect(() => {
    if (visible) {
      refresh();
      setSaveDir(getSaveDir());
    }
  }, [visible, refresh]);

  const open = async (entry: FileEntry) => {
    try {
      const file = new File(entry.uri);
      if (await file.canPreview()) await file.preview();
      else Alert.alert("No app on this phone can open this file type");
    } catch (e) {
      Alert.alert("Could not open file", String(e));
    }
  };

  const changeFolder = async () => {
    const dir = await chooseSaveDir();
    if (dir) setSaveDir(dir);
  };

  const save = async (entry: FileEntry) => {
    try {
      const dir = saveDir ?? (await chooseSaveDir());
      if (!dir) return; // the user cancelled the picker
      setSaveDir(dir);
      setBusy(`Saving ${entry.name}...`);
      const name = await saveReceived(entry, dir);
      Alert.alert("Saved", `${name} was saved to the folder "${dir.name}".`);
    } catch (e) {
      Alert.alert("Could not save the file", String(e));
    } finally {
      setBusy(null);
      refresh();
    }
  };

  const confirmDelete = (entry: FileEntry) => {
    Alert.alert(`Delete "${entry.name}"?`, "This cannot be undone.", [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          try {
            deleteReceived(entry);
          } catch (e) {
            Alert.alert("Could not delete", String(e));
          }
          refresh();
        },
      },
    ]);
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <View
        style={{
          flex: 1,
          backgroundColor: t.background,
          paddingTop: insets.top,
        }}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            padding: 12,
            backgroundColor: t.surface,
          }}
        >
          <Pressable onPress={onClose} hitSlop={10}>
            <Ionicons name="arrow-back" size={24} color={t.text} />
          </Pressable>
          <Text
            style={{
              flex: 1,
              marginLeft: 12,
              color: t.text,
              fontSize: 16,
              fontWeight: "600",
            }}
          >
            Received files
          </Text>
        </View>

        <View
          style={{ flexDirection: "row", alignItems: "center", padding: 12 }}
        >
          <Text numberOfLines={1} style={{ flex: 1, color: t.textMuted }}>
            Save location: {saveDir ? saveDir.name : "not chosen yet"}
          </Text>
          <Pressable onPress={changeFolder} hitSlop={10}>
            <Text style={{ color: t.primary }}>
              {saveDir ? "Change" : "Choose"}
            </Text>
          </Pressable>
        </View>

        {busy && (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              paddingHorizontal: 12,
              paddingBottom: 8,
            }}
          >
            <ActivityIndicator color={t.primary} />
            <Text style={{ color: t.textMuted, marginLeft: 8 }}>{busy}</Text>
          </View>
        )}

        <FlatList
          data={items}
          keyExtractor={(e) => e.uri}
          contentContainerStyle={{ paddingBottom: insets.bottom }}
          ListEmptyComponent={
            <Text
              style={{ color: t.textMuted, textAlign: "center", marginTop: 40 }}
            >
              Nothing here yet. Files you download from other phones appear
              here.
            </Text>
          }
          renderItem={({ item }) => (
            <Pressable
              onPress={() => setSelected(item)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                padding: 14,
                borderBottomWidth: 1,
                borderBottomColor: t.border,
              }}
            >
              <Ionicons name="document-outline" size={26} color={t.textMuted} />
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text numberOfLines={1} style={{ color: t.text, fontSize: 16 }}>
                  {item.name}
                </Text>
                <Text style={{ color: t.textMuted, fontSize: 12 }}>
                  {formatSize(item.size)}
                </Text>
              </View>
              <Ionicons
                name="ellipsis-vertical"
                size={20}
                color={t.textMuted}
              />
            </Pressable>
          )}
        />

        <ActionSheet
          visible={selected !== null}
          title={selected?.name ?? ""}
          onClose={() => setSelected(null)}
          actions={
            selected
              ? [
                  {
                    label: "Open",
                    icon: "open-outline",
                    onPress: () => open(selected),
                  },
                  {
                    label: "Save to folder",
                    icon: "save-outline",
                    onPress: () => save(selected),
                  },
                  {
                    label: "Delete",
                    icon: "trash-outline",
                    destructive: true,
                    onPress: () => confirmDelete(selected),
                  },
                ]
              : []
          }
        />
      </View>
    </Modal>
  );
}
