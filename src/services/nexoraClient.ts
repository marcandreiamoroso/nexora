import type { File } from "expo-file-system";
import * as FileSystem from "expo-file-system/legacy";
import { getDb } from "./db";
import { newReceivedFile } from "./receivedFiles";
import * as NexoraNet from "@modules/nexora-net";
import { randomHex } from "./crypto";

type Target = { host: string; port: number };
export type PingReply = {
  app: string;
  protocol: number;
  name: string;
  hostId: string;
};

async function timedFetch(
  url: string,
  init: RequestInit = {},
  timeoutMs = 4000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (e) {
    if ((e as Error).name === "AbortError")
      throw new Error("The device did not answer in time");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export async function pingDevice(target: Target): Promise<PingReply> {
  const res = await timedFetch(`http://${target.host}:${target.port}/ping`);
  if (!res.ok) throw new Error(`The device answered with error ${res.status}`);
  const data = await res.json();
  if (data.app !== "nexora")
    throw new Error("That device is not running Nexora");
  return data as PingReply;
}

export async function pairWithHost(
  target: Target,
  code: string,
  myName: string,
): Promise<{ hostId: string; hostName: string }> {
  const res = await timedFetch(`http://${target.host}:${target.port}/pair`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code, deviceName: myName }),
  });
  const data: any = await res.json().catch(() => ({}));
  if (res.status === 403) {
    throw new Error(
      data.error === "wrong_code"
        ? "Wrong code"
        : "No active code. Ask the owner for a new one.",
    );
  }
  if (!res.ok || !data.token)
    throw new Error(`The device answered with error ${res.status}`);

  const db = await getDb();
  await db.runAsync(
    `INSERT OR REPLACE INTO paired_hosts (id, name, token, last_host, last_port, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      data.hostId,
      data.hostName,
      data.token,
      target.host,
      target.port,
      Date.now(),
    ],
  );
  return { hostId: data.hostId, hostName: data.hostName };
}

// Sends a request to a host this phone has paired with, including the token.
export async function callHost(
  hostId: string,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const db = await getDb();
  const row = await db.getFirstAsync<{
    token: string;
    last_host: string;
    last_port: number;
  }>("SELECT token, last_host, last_port FROM paired_hosts WHERE id = ?", [
    hostId,
  ]);
  if (!row) throw new Error("This device is not paired");
  return timedFetch(`http://${row.last_host}:${row.last_port}${path}`, {
    ...init,
    headers: {
      ...((init.headers as Record<string, string>) ?? {}),
      Authorization: `Bearer ${row.token}`,
    },
  });
}

export async function whoAmI(hostId: string) {
  const res = await callHost(hostId, "/whoami");
  if (res.status === 401)
    throw new Error("The host no longer trusts this device");
  if (!res.ok) throw new Error(`The device answered with error ${res.status}`);
  return (await res.json()) as {
    id: string;
    name: string;
    permissions: { browse: boolean; download: boolean; upload: boolean };
  };
}

export type RemoteEntry = {
  name: string;
  isDirectory: boolean;
  size: number | null;
};

export async function listRemote(hostId: string, path: string) {
  const res = await callHost(hostId, `/files?path=${encodeURIComponent(path)}`);
  if (res.status === 401)
    throw new Error("This device no longer trusts you. Pair again.");
  if (res.status === 403)
    throw new Error("You do not have permission to browse this device.");
  if (res.status === 409)
    throw new Error("The owner has not chosen a shared folder yet.");
  if (res.status === 404) throw new Error("That folder no longer exists.");
  if (!res.ok) throw new Error(`The device answered with error ${res.status}`);
  return (await res.json()) as { path: string; entries: RemoteEntry[] };
}

export async function listPairedHosts(): Promise<
  { id: string; name: string }[]
> {
  const db = await getDb();
  return db.getAllAsync<{ id: string; name: string }>(
    "SELECT id, name FROM paired_hosts ORDER BY created_at DESC",
  );
}

// Phones get new Wi-Fi addresses, so refresh the saved one whenever we see the host.
export async function updateHostAddress(
  hostId: string,
  host: string,
  port: number,
) {
  const db = await getDb();
  await db.runAsync(
    "UPDATE paired_hosts SET last_host = ?, last_port = ? WHERE id = ?",
    [host, port, hostId],
  );
}

export async function forgetHost(hostId: string) {
  const db = await getDb();
  await db.runAsync("DELETE FROM paired_hosts WHERE id = ?", [hostId]);
}

async function getHostAddress(hostId: string) {
  const db = await getDb();
  const row = await db.getFirstAsync<{ last_host: string; last_port: number }>(
    "SELECT last_host, last_port FROM paired_hosts WHERE id = ?",
    [hostId],
  );
  if (!row) throw new Error("This device is not paired");
  return { host: row.last_host, port: row.last_port };
}

export async function downloadFromHost(
  hostId: string,
  remotePath: string,
  onProgress?: (fraction: number) => void,
): Promise<File> {
  // 1. Ask for a ticket (the host checks our token and permissions here).
  const res = await callHost(hostId, "/download", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: remotePath }),
  });
  if (res.status === 401)
    throw new Error("This device no longer trusts you. Pair again.");
  if (res.status === 403)
    throw new Error("You do not have permission to download from this device.");
  if (res.status === 404) throw new Error("That file no longer exists.");
  if (!res.ok) throw new Error(`The device answered with error ${res.status}`);
  const { ticket, name } = (await res.json()) as {
    ticket: string;
    name: string;
  };

  // 2. Fetch the bytes with the ticket and report progress.
  const addr = await getHostAddress(hostId);
  const dest = newReceivedFile(name);
  const task = FileSystem.createDownloadResumable(
    `http://${addr.host}:${addr.port}/dl/${ticket}`,
    dest.uri,
    {},
    (p) => {
      if (p.totalBytesExpectedToWrite > 0)
        onProgress?.(p.totalBytesWritten / p.totalBytesExpectedToWrite);
    },
  );
  try {
    const result = await task.downloadAsync();
    if (!result || result.status !== 200)
      throw new Error("The download did not finish");
    return dest;
  } catch (e) {
    try {
      if (dest.exists) dest.delete(); // never leave a half-downloaded file behind
    } catch {
      // ignore
    }
    throw e;
  }
}

export async function uploadToHost(
  hostId: string,
  remoteFolder: string,
  fileUri: string,
  mime: string | null,
  onProgress?: (fraction: number) => void,
): Promise<string> {
  const info = NexoraNet.getFileInfo(fileUri);
  if (info.size < 0) throw new Error("Could not read the size of that file");
  const name = info.name || "file";

  // 1. Ask the host for permission and a ticket.
  const res = await callHost(hostId, "/upload", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      path: remoteFolder,
      name,
      size: info.size,
      mime: mime || "application/octet-stream",
    }),
  });
  if (res.status === 401)
    throw new Error("This device no longer trusts you. Pair again.");
  if (res.status === 403)
    throw new Error("The owner has not allowed you to upload.");
  if (res.status === 404)
    throw new Error("That folder no longer exists on the other phone.");
  if (res.status === 409)
    throw new Error("The owner has not chosen a shared folder yet.");
  if (res.status === 413) throw new Error("That file is too large to upload.");
  if (res.status === 400)
    throw new Error("The other phone did not accept that file name.");
  if (!res.ok) throw new Error(`The device answered with error ${res.status}`);
  const { ticket, name: finalName } = (await res.json()) as {
    ticket: string;
    name: string;
  };

  // 2. Stream the bytes with the ticket.
  const addr = await getHostAddress(hostId);
  const id = randomHex(8);
  const sub = NexoraNet.addUploadProgressListener((e) => {
    if (e.id === id && e.total > 0) onProgress?.(e.sent / e.total);
  });
  try {
    const result = await NexoraNet.uploadFile(
      id,
      `http://${addr.host}:${addr.port}/ul/${ticket}`,
      fileUri,
      info.size,
    );
    if (result.status !== 200)
      throw new Error("The other phone could not store the file");
    return finalName;
  } finally {
    sub.remove();
  }
}
