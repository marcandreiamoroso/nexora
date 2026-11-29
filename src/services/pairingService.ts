import Storage from "expo-sqlite/kv-store";
import { randomCode, randomHex, sha256 } from "./crypto";
import { getDb } from "./db";

const CODE_TTL_MS = 2 * 60 * 1000;
const MAX_ATTEMPTS = 5;

export type TrustedDevice = {
  id: string;
  name: string;
  canBrowse: boolean;
  canDownload: boolean;
  canUpload: boolean;
  createdAt: number;
  lastSeen: number | null;
};

type DeviceRow = {
  id: string;
  name: string;
  can_browse: number;
  can_download: number;
  can_upload: number;
  created_at: number;
  last_seen: number | null;
};

const toDevice = (r: DeviceRow): TrustedDevice => ({
  id: r.id,
  name: r.name,
  canBrowse: !!r.can_browse,
  canDownload: !!r.can_download,
  canUpload: !!r.can_upload,
  createdAt: r.created_at,
  lastSeen: r.last_seen,
});

// A stable ID for this phone as a host, so others can recognise it later.
export function getHostId(): string {
  let id = Storage.getItemSync("hostId");
  if (!id) {
    id = randomHex(8);
    Storage.setItemSync("hostId", id);
  }
  return id;
}

type ActiveCode = { code: string; expiresAt: number; attempts: number };
let active: ActiveCode | null = null;

const listeners = new Set<() => void>();
export function subscribePairing(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
const notify = () => listeners.forEach((cb) => cb());

export function createPairingCode(): { code: string; expiresAt: number } {
  active = {
    code: randomCode(),
    expiresAt: Date.now() + CODE_TTL_MS,
    attempts: 0,
  };
  return { code: active.code, expiresAt: active.expiresAt };
}

export function cancelPairing() {
  active = null;
}

export async function completePairing(
  code: string,
  deviceName: string,
): Promise<
  | { ok: true; token: string; deviceId: string }
  | { ok: false; status: number; error: string }
> {
  const a = active;
  if (!a || Date.now() > a.expiresAt) {
    active = null;
    return { ok: false, status: 403, error: "no_active_code" };
  }
  if (String(code) !== a.code) {
    a.attempts += 1;
    if (a.attempts >= MAX_ATTEMPTS) active = null; // too many guesses: burn the code
    return { ok: false, status: 403, error: "wrong_code" };
  }

  active = null; // a code works only once, even if two requests arrive together

  const token = randomHex(32);
  const id = randomHex(8);
  const db = await getDb();
  await db.runAsync(
    "INSERT INTO trusted_devices (id, name, token_hash, created_at) VALUES (?, ?, ?, ?)",
    [id, deviceName.slice(0, 60), await sha256(token), Date.now()],
  );
  notify();
  return { ok: true, token, deviceId: id };
}

// Returns the device that owns the token in the request, or null.
export async function authenticate(
  headers: Record<string, string>,
): Promise<TrustedDevice | null> {
  const auth = headers["authorization"] ?? "";
  if (!auth.startsWith("Bearer ")) return null;
  const token = auth.slice(7).trim();
  if (!token) return null;

  const db = await getDb();
  const row = await db.getFirstAsync<DeviceRow>(
    "SELECT * FROM trusted_devices WHERE token_hash = ?",
    [await sha256(token)],
  );
  if (!row) return null;
  await db.runAsync("UPDATE trusted_devices SET last_seen = ? WHERE id = ?", [
    Date.now(),
    row.id,
  ]);
  return toDevice(row);
}

export async function listTrustedDevices(): Promise<TrustedDevice[]> {
  const db = await getDb();
  const rows = await db.getAllAsync<DeviceRow>(
    "SELECT * FROM trusted_devices ORDER BY created_at DESC",
  );
  return rows.map(toDevice);
}

export async function revokeDevice(id: string): Promise<void> {
  const db = await getDb();
  await db.runAsync("DELETE FROM trusted_devices WHERE id = ?", [id]);
}

const PERMISSION_COLUMNS = {
  browse: "can_browse",
  download: "can_download",
  upload: "can_upload",
} as const;

// The column name comes from this fixed list, never from request data.
export async function setPermission(
  id: string,
  key: keyof typeof PERMISSION_COLUMNS,
  value: boolean,
): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `UPDATE trusted_devices SET ${PERMISSION_COLUMNS[key]} = ? WHERE id = ?`,
    [value ? 1 : 0, id],
  );
}
