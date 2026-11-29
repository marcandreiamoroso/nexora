import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Modal, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { File } from 'expo-file-system';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/hooks/useTheme';
import { formatSize } from '@/services/fileService';
import { downloadFromHost, listRemote, uploadToHost } from '@/services/nexoraClient';
import type { RemoteEntry } from '@/services/nexoraClient';

type Props = { visible: boolean; hostId: string; hostName: string; onClose: () => void };

export default function RemoteBrowser({ visible, hostId, hostName, onClose }: Props) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [segments, setSegments] = useState<string[]>([]);
  const [entries, setEntries] = useState<RemoteEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<Record<string, string>>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const path = segments.join('/');

  useEffect(() => {
    if (!visible) {
      setSegments([]);
      setStatus({});
      setBanner(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    listRemote(hostId, path)
      .then((r) => {
        if (!cancelled) setEntries(r.entries);
      })
      .catch((e) => {
        if (!cancelled) {
          setError((e as Error).message);
          setEntries([]);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [visible, hostId, path, reload]);

  const goBack = () => (segments.length > 0 ? setSegments((s) => s.slice(0, -1)) : onClose());

  const download = async (item: RemoteEntry) => {
    const key = [...segments, item.name].join('/');
    if (status[key]?.startsWith('Downloading')) return;
    setStatus((s) => ({ ...s, [key]: 'Downloading 0%' }));
    try {
      const file = await downloadFromHost(hostId, key, (f) =>
        setStatus((s) => ({ ...s, [key]: `Downloading ${Math.round(f * 100)}%` }))
      );
      setStatus((s) => ({ ...s, [key]: `Saved (${formatSize(file.size)})` }));
      Alert.alert('Download complete', `${file.name} was saved in Nexora Received.`, [
        { text: 'Later', style: 'cancel' },
        {
          text: 'Open',
          onPress: async () => {
            try {
              if (await file.canPreview()) await file.preview();
              else Alert.alert('No app on this phone can open this file type');
            } catch (e) {
              Alert.alert('Could not open file', String(e));
            }
          },
        },
      ]);
    } catch (e) {
      setStatus((s) => ({ ...s, [key]: `Failed: ${(e as Error).message}` }));
    }
  };

  const upload = async () => {
    let picked;
    try {
      picked = await File.pickFileAsync();
    } catch {
      return; // the user closed the picker
    }
    const file = (Array.isArray(picked) ? picked[0] : picked) as File | undefined;
    if (!file) return;

    setBanner('Uploading 0%');
    try {
      const finalName = await uploadToHost(hostId, path, file.uri, file.type ?? null, (f) =>
        setBanner(`Uploading ${Math.round(f * 100)}%`)
      );
      setBanner(`Uploaded as "${finalName}"`);
      setReload((n) => n + 1); // refresh the listing
    } catch (e) {
      setBanner(`Upload failed: ${(e as Error).message}`);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={goBack}>
      <View style={{ flex: 1, backgroundColor: t.background, paddingTop: insets.top }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', padding: 12, backgroundColor: t.surface }}>
          <Pressable onPress={goBack} hitSlop={10}>
            <Ionicons name="arrow-back" size={24} color={t.text} />
          </Pressable>
          <View style={{ flex: 1, marginLeft: 12 }}>
            <Text numberOfLines={1} style={{ color: t.text, fontSize: 16, fontWeight: '600' }}>{hostName}</Text>
            <Text numberOfLines={1} style={{ color: t.textMuted, fontSize: 12 }}>/{path}</Text>
          </View>
          <Pressable onPress={upload} hitSlop={10} style={{ marginRight: 16 }}>
            <Ionicons name="cloud-upload-outline" size={24} color={t.primary} />
          </Pressable>
          <Pressable onPress={onClose} hitSlop={10}>
            <Ionicons name="close" size={24} color={t.text} />
          </Pressable>
        </View>

        {banner && <Text style={{ color: t.text, padding: 12, backgroundColor: t.surface }}>{banner}</Text>}
        {loading && <ActivityIndicator style={{ marginTop: 24 }} color={t.primary} />}
        {error && <Text style={{ color: '#DC2626', padding: 16 }}>{error}</Text>}

        <FlatList
          data={entries}
          keyExtractor={(e) => e.name}
          contentContainerStyle={{ paddingBottom: insets.bottom }}
          ListEmptyComponent={
            !loading && !error ? (
              <Text style={{ color: t.textMuted, textAlign: 'center', marginTop: 40 }}>This folder is empty</Text>
            ) : null
          }
          renderItem={({ item }) => {
            const key = [...segments, item.name].join('/');
            return (
              <Pressable
                onPress={() => (item.isDirectory ? setSegments((s) => [...s, item.name]) : download(item))}
                style={{ flexDirection: 'row', alignItems: 'center', padding: 14, borderBottomWidth: 1, borderBottomColor: t.border }}
              >
                <Ionicons
                  name={item.isDirectory ? 'folder' : 'document-outline'}
                  size={26}
                  color={item.isDirectory ? t.primary : t.textMuted}
                />
                <View style={{ flex: 1, marginLeft: 12 }}>
                  <Text numberOfLines={1} style={{ color: t.text, fontSize: 16 }}>{item.name}</Text>
                  {!item.isDirectory && (
                    <Text style={{ color: t.textMuted, fontSize: 12 }}>
                      {formatSize(item.size)}
                      {status[key] ? `  ·  ${status[key]}` : '  ·  tap to download'}
                    </Text>
                  )}
                </View>
              </Pressable>
            );
          }}
        />
      </View>
    </Modal>
  );
}