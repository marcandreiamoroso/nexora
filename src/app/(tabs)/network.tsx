import ReceivedFiles from "@/components/ReceivedFiles";
import RemoteBrowser from "@/components/RemoteBrowser";
import TextPromptModal from "@/components/TextPromptModal";
import { useTheme } from "@/hooks/useTheme";
import { startHosting, stopHosting } from "@/services/hostService";
import {
  forgetHost,
  listPairedHosts,
  pairWithHost,
  pingDevice,
  updateHostAddress,
  whoAmI,
} from "@/services/nexoraClient";
import type { TrustedDevice } from "@/services/pairingService";
import {
  cancelPairing,
  createPairingCode,
  listTrustedDevices,
  revokeDevice,
  setPermission,
  subscribePairing,
} from '@/services/pairingService';
import { Ionicons } from "@expo/vector-icons";
import type { DiscoveredDevice } from "@modules/nexora-net";
import * as NexoraNet from "@modules/nexora-net";
import * as Device from "expo-device";
import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, Pressable, Switch, Text, View } from "react-native";

const PORT = 8765;

export default function NetworkScreen() {
  const t = useTheme();
  const deviceName = Device.deviceName ?? Device.modelName ?? "Android phone";

  const [ip, setIp] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [devices, setDevices] = useState<DiscoveredDevice[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pingStatus, setPingStatus] = useState<Record<string, string>>({});
  const [pairCode, setPairCode] = useState<{
    code: string;
    expiresAt: number;
  } | null>(null);
  const [now, setNow] = useState(Date.now());
  const [trusted, setTrusted] = useState<TrustedDevice[]>([]);
  const [hosts, setHosts] = useState<{ id: string; name: string }[]>([]);
  const [browsing, setBrowsing] = useState<{ id: string; name: string } | null>(
    null,
  );
  const [pairTarget, setPairTarget] = useState<{
    host: string;
    port: number;
  } | null>(null);
  const myName = useRef<string | null>(null);
  const [showReceived, setShowReceived] = useState(false);

  const refreshTrusted = useCallback(() => {
    listTrustedDevices()
      .then(setTrusted)
      .catch(() => { });
  }, []);

  const refreshHosts = useCallback(() => {
    listPairedHosts()
      .then(setHosts)
      .catch(() => { });
  }, []);

  useEffect(() => {
    setIp(NexoraNet.getLocalIpAddress());
    refreshTrusted();
    refreshHosts();

    const found = NexoraNet.addDeviceFoundListener((d) => {
      if (d.name === myName.current) return;
      setDevices((prev) => [...prev.filter((p) => p.name !== d.name), d]);
    });
    const lost = NexoraNet.addDeviceLostListener(({ name }) =>
      setDevices((prev) => prev.filter((p) => p.name !== name)),
    );
    const failed = NexoraNet.addErrorListener(({ message }) =>
      setError(message),
    );
    const unsubscribe = subscribePairing(() => {
      setPairCode(null);
      refreshTrusted();
    });

    return () => {
      found.remove();
      lost.remove();
      failed.remove();
      unsubscribe();
      stopHosting();
      NexoraNet.stopDiscovery();
      NexoraNet.stopAdvertising();
    };
  }, [refreshTrusted, refreshHosts]);

  // Countdown for the pairing code.
  useEffect(() => {
    if (!pairCode) return;
    const timer = setInterval(() => {
      const n = Date.now();
      setNow(n);
      if (n > pairCode.expiresAt) {
        cancelPairing();
        setPairCode(null);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [pairCode]);

  const toggleVisible = async (on: boolean) => {
    setError(null);
    try {
      if (on) {
        startHosting(deviceName, PORT);
        myName.current = await NexoraNet.startAdvertising(deviceName, PORT);
        setVisible(true);
      } else {
        cancelPairing();
        setPairCode(null);
        NexoraNet.stopAdvertising();
        stopHosting();
        myName.current = null;
        setVisible(false);
      }
    } catch (e) {
      stopHosting();
      setError(String(e));
      setVisible(false);
    }
  };

  const toggleScan = () => {
    setError(null);
    if (scanning) {
      NexoraNet.stopDiscovery();
      setScanning(false);
    } else {
      setDevices([]);
      NexoraNet.startDiscovery();
      setScanning(true);
    }
  };

  const check = async (key: string, host: string, port: number) => {
    setPingStatus((s) => ({ ...s, [key]: "Checking..." }));
    try {
      const reply = await pingDevice({ host, port });
      await updateHostAddress(reply.hostId, host, port); // keeps a paired host's address current
      setPingStatus((s) => ({ ...s, [key]: `Connected to "${reply.name}"` }));
    } catch (e) {
      setPingStatus((s) => ({
        ...s,
        [key]: `Failed: ${(e as Error).message}`,
      }));
    }
  };

  const doPair = async (value: string) => {
    const target = pairTarget;
    if (!target) return;
    setPairTarget(null);
    setNotice("Pairing...");
    try {
      const host = await pairWithHost(target, value.trim(), deviceName);
      const me = await whoAmI(host.hostId); // proves the new token works
      refreshHosts();
      setNotice(
        `Paired with "${host.hostName}". It sees this phone as "${me.name}".`,
      );
    } catch (e) {
      setNotice(`Pairing failed: ${(e as Error).message}`);
    }
  };

  const card = {
    backgroundColor: t.surface,
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
  };
  const link = { color: t.primary, marginTop: 10 };
  const secondsLeft = pairCode
    ? Math.max(0, Math.round((pairCode.expiresAt - now) / 1000))
    : 0;

  const header = (
    <View>
      <View style={card}>
        <Text style={{ color: t.textMuted, fontSize: 12 }}>THIS PHONE</Text>
        <Text
          style={{
            color: t.text,
            fontSize: 18,
            fontWeight: "600",
            marginTop: 4,
          }}
        >
          {deviceName}
        </Text>
        <Text style={{ color: t.textMuted, marginTop: 2 }}>
          {ip ? `Wi-Fi address: ${ip}` : "Not connected to a Wi-Fi network"}
        </Text>
        <View
          style={{ flexDirection: "row", alignItems: "center", marginTop: 12 }}
        >
          <Text style={{ flex: 1, color: t.text }}>
            Visible to nearby devices
          </Text>
          <Switch
            value={visible}
            onValueChange={toggleVisible}
            trackColor={{ true: t.secondary }}
            thumbColor={visible ? t.primary : undefined}
          />
        </View>

        {visible && ip && (
          <>
            <Text style={{ color: t.textMuted, fontSize: 12, marginTop: 8 }}>
              Test in a browser: http://{ip}:{PORT}/ping
            </Text>
            <Pressable onPress={() => check("self", ip, PORT)}>
              <Text style={link}>Test this phone</Text>
            </Pressable>
            {pingStatus["self"] && (
              <Text style={{ color: t.textMuted, fontSize: 12, marginTop: 4 }}>
                {pingStatus["self"]}
              </Text>
            )}

            {pairCode ? (
              <View style={{ marginTop: 14, alignItems: "center" }}>
                <Text style={{ color: t.textMuted, fontSize: 12 }}>
                  PAIRING CODE ({secondsLeft}s left)
                </Text>
                <Text
                  style={{
                    color: t.text,
                    fontSize: 34,
                    fontWeight: "700",
                    letterSpacing: 6,
                  }}
                >
                  {pairCode.code}
                </Text>
                <Pressable
                  onPress={() => {
                    cancelPairing();
                    setPairCode(null);
                  }}
                >
                  <Text style={{ color: t.textMuted }}>Cancel</Text>
                </Pressable>
              </View>
            ) : (
              <Pressable onPress={() => setPairCode(createPairingCode())}>
                <Text style={link}>Show pairing code</Text>
              </Pressable>
            )}

            <Pressable onPress={() => setPairTarget({ host: ip, port: PORT })}>
              <Text style={link}>Pair with this phone (test)</Text>
            </Pressable>
          </>
        )}
      </View>

      {notice && (
        <Text style={{ color: t.text, marginBottom: 12 }}>{notice}</Text>
      )}

      {trusted.map((d) => (
        <View key={d.id} style={{ marginTop: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Text style={{ flex: 1, color: t.text }}>{d.name}</Text>
            <Pressable
              onPress={async () => {
                await revokeDevice(d.id);
                refreshTrusted();
              }}
            >
              <Text style={{ color: '#DC2626' }}>Remove</Text>
            </Pressable>
          </View>
          <View style={{ flexDirection: 'row', marginTop: 4 }}>
            {(
              [
                ['browse', 'Browse', d.canBrowse],
                ['download', 'Download', d.canDownload],
                ['upload', 'Upload', d.canUpload],
              ] as const
            ).map(([key, label, on]) => (
              <Pressable
                key={key}
                onPress={async () => {
                  await setPermission(d.id, key, !on);
                  refreshTrusted();
                }}
                style={{ marginRight: 14 }}
              >
                <Text style={{ color: on ? t.primary : t.textMuted, fontSize: 13 }}>
                  {on ? '✓' : '✗'} {label}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      ))}

      {hosts.length > 0 && (
        <View style={card}>
          <Text style={{ color: t.textMuted, fontSize: 12 }}>
            YOU CAN BROWSE
          </Text>
          {hosts.map((h) => (
            <View
              key={h.id}
              style={{
                flexDirection: "row",
                alignItems: "center",
                marginTop: 8,
              }}
            >
              <Text style={{ flex: 1, color: t.text }}>{h.name}</Text>
              <Pressable
                onPress={() => setBrowsing(h)}
                style={{ marginRight: 16 }}
              >
                <Text style={{ color: t.primary, fontWeight: "600" }}>
                  Browse
                </Text>
              </Pressable>
              <Pressable
                onPress={async () => {
                  await forgetHost(h.id);
                  refreshHosts();
                }}
              >
                <Text style={{ color: "#DC2626" }}>Forget</Text>
              </Pressable>
            </View>
          ))}
        </View>
      )}

      <View
        style={{ flexDirection: "row", alignItems: "center", marginBottom: 8 }}
      >
        <Pressable
          onPress={() => setShowReceived(true)}
          style={{ ...card, flexDirection: "row", alignItems: "center" }}
        >
          <Ionicons name="download-outline" size={22} color={t.primary} />
          <Text style={{ color: t.text, marginLeft: 12, flex: 1 }}>
            Received files
          </Text>
          <Ionicons name="chevron-forward" size={20} color={t.textMuted} />
        </Pressable>

        <Text
          style={{ flex: 1, color: t.text, fontSize: 16, fontWeight: "600" }}
        >
          Nearby devices
        </Text>
        <Pressable
          onPress={toggleScan}
          style={{
            backgroundColor: t.primary,
            paddingHorizontal: 16,
            paddingVertical: 8,
            borderRadius: 8,
          }}
        >
          <Text style={{ color: "#fff", fontWeight: "600" }}>
            {scanning ? "Stop" : "Scan"}
          </Text>
        </Pressable>
      </View>

      {error && (
        <Text style={{ color: "#DC2626", marginBottom: 8 }}>{error}</Text>
      )}
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: t.background, padding: 16 }}>
      <FlatList
        data={devices}
        keyExtractor={(d) => d.name}
        ListHeaderComponent={header}
        ListEmptyComponent={
          <Text
            style={{ color: t.textMuted, textAlign: "center", marginTop: 32 }}
          >
            {scanning
              ? "Looking for devices..."
              : "Tap Scan to look for nearby phones"}
          </Text>
        }
        renderItem={({ item }) => (
          <Pressable
            onPress={() => check(item.name, item.host, item.port)}
            style={{
              ...card,
              marginBottom: 8,
              flexDirection: "row",
              alignItems: "center",
            }}
          >
            <Ionicons
              name="phone-portrait-outline"
              size={26}
              color={t.primary}
            />
            <View style={{ marginLeft: 12, flex: 1 }}>
              <Text style={{ color: t.text, fontSize: 16 }}>{item.name}</Text>
              <Text style={{ color: t.textMuted, fontSize: 12 }}>
                {item.host}:{item.port}
              </Text>
              {pingStatus[item.name] && (
                <Text
                  style={{ color: t.textMuted, fontSize: 12, marginTop: 2 }}
                >
                  {pingStatus[item.name]}
                </Text>
              )}
            </View>
            <Pressable
              onPress={() =>
                setPairTarget({ host: item.host, port: item.port })
              }
              hitSlop={8}
            >
              <Text style={{ color: t.primary, fontWeight: "600" }}>Pair</Text>
            </Pressable>
          </Pressable>
        )}
      />

      <TextPromptModal
        visible={pairTarget !== null}
        title="Enter the 6-digit pairing code"
        confirmLabel="Pair"
        onConfirm={doPair}
        onCancel={() => setPairTarget(null)}
      />

      <ReceivedFiles
        visible={showReceived}
        onClose={() => setShowReceived(false)}
      />

      <RemoteBrowser
        visible={browsing !== null}
        hostId={browsing?.id ?? ""}
        hostName={browsing?.name ?? ""}
        onClose={() => setBrowsing(null)}
      />
    </View>
  );
}
