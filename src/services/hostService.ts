import type { ServerRequest } from "@modules/nexora-net";
import * as NexoraNet from "@modules/nexora-net";
import { randomHex } from "./crypto";
import { authenticate, completePairing, getHostId } from "./pairingService";
import {
  SharedError,
  listShared,
  resolveFile,
  resolveFolder,
} from "./sharedFolder";
import { uniqueName, validateName } from "./fileService";

type Reply = { status: number; body: unknown };
type Handler = (req: ServerRequest) => Reply | Promise<Reply>;

const routes: Record<string, Handler> = {};
let deviceName = "Nexora device";
let subscription: { remove: () => void } | null = null;

function firstQuery(query: unknown, key: string): string {
  const v = (query as Record<string, unknown> | undefined)?.[key];
  if (Array.isArray(v)) return String(v[0] ?? "");
  return typeof v === "string" ? v : "";
}

export function route(method: string, path: string, handler: Handler) {
  routes[`${method} ${path}`] = handler;
}

route("GET", "/ping", () => ({
  status: 200,
  body: { app: "nexora", protocol: 1, name: deviceName, hostId: getHostId() },
}));

route("POST", "/pair", async (req) => {
  let data: any;
  try {
    data = JSON.parse(req.body);
  } catch {
    return { status: 400, body: { error: "bad_json" } };
  }
  if (typeof data?.code !== "string" || typeof data?.deviceName !== "string") {
    return { status: 400, body: { error: "bad_request" } };
  }
  const result = await completePairing(data.code, data.deviceName);
  if (!result.ok)
    return { status: result.status, body: { error: result.error } };
  return {
    status: 200,
    body: { token: result.token, hostId: getHostId(), hostName: deviceName },
  };
});

route("GET", "/whoami", async (req) => {
  const device = await authenticate(req.headers);
  if (!device) return { status: 401, body: { error: "unauthorized" } };
  return {
    status: 200,
    body: {
      id: device.id,
      name: device.name,
      permissions: {
        browse: device.canBrowse,
        download: device.canDownload,
        upload: device.canUpload,
      },
    },
  };
});

route("GET", "/files", async (req) => {
  const device = await authenticate(req.headers);
  if (!device) return { status: 401, body: { error: "unauthorized" } };
  if (!device.canBrowse) return { status: 403, body: { error: "forbidden" } };
  try {
    return { status: 200, body: listShared(firstQuery(req.query, "path")) };
  } catch (e) {
    if (e instanceof SharedError)
      return { status: e.status, body: { error: e.code } };
    throw e;
  }
});

route("POST", "/download", async (req) => {
  const device = await authenticate(req.headers);
  if (!device) return { status: 401, body: { error: "unauthorized" } };
  if (!device.canDownload) return { status: 403, body: { error: "forbidden" } };

  let data: any;
  try {
    data = JSON.parse(req.body);
  } catch {
    return { status: 400, body: { error: "bad_json" } };
  }
  if (typeof data?.path !== "string")
    return { status: 400, body: { error: "bad_request" } };

  try {
    const file = resolveFile(data.path);
    const ticket = randomHex(16);
    NexoraNet.registerDownload(
      ticket,
      file.uri,
      file.name,
      file.size,
      file.mime,
      120,
    );
    return { status: 200, body: { ticket, name: file.name, size: file.size } };
  } catch (e) {
    if (e instanceof SharedError)
      return { status: e.status, body: { error: e.code } };
    throw e;
  }
});

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024 * 1024; // 4 GB

route("POST", "/upload", async (req) => {
  const device = await authenticate(req.headers);
  if (!device) return { status: 401, body: { error: "unauthorized" } };
  if (!device.canUpload) return { status: 403, body: { error: "forbidden" } };

  let data: any;
  try {
    data = JSON.parse(req.body);
  } catch {
    return { status: 400, body: { error: "bad_json" } };
  }
  const { path, name, size, mime } = data ?? {};
  if (
    typeof path !== "string" ||
    typeof name !== "string" ||
    !Number.isInteger(size) ||
    size < 0
  ) {
    return { status: 400, body: { error: "bad_request" } };
  }
  if (validateName(name) !== null || name.length > 150) {
    return { status: 400, body: { error: "bad_name" } };
  }
  if (size > MAX_UPLOAD_BYTES)
    return { status: 413, body: { error: "too_large" } };

  try {
    const { dir } = resolveFolder(path); // the folder must already exist inside the shared folder
    const finalName = uniqueName(dir, name.trim());
    const safeMime =
      typeof mime === "string" && /^[\w.+-]+\/[\w.+-]+$/.test(mime)
        ? mime
        : "application/octet-stream";
    const file = dir.createFile(finalName, safeMime); // empty placeholder; Kotlin fills it in
    const ticket = randomHex(16);
    NexoraNet.registerUpload(ticket, file.uri, size, 300);
    return { status: 200, body: { ticket, name: file.name } };
  } catch (e) {
    if (e instanceof SharedError)
      return { status: e.status, body: { error: e.code } };
    throw e;
  }
});

async function handle(req: ServerRequest) {
  let reply: Reply;
  try {
    const handler = routes[`${req.method} ${req.path}`];
    reply = handler
      ? await handler(req)
      : { status: 404, body: { error: "not_found" } };
  } catch {
    reply = { status: 500, body: { error: "server_error" } };
  }
  NexoraNet.respondToRequest(req.id, reply.status, JSON.stringify(reply.body));
}

export function startHosting(name: string, port: number): number {
  deviceName = name;
  subscription?.remove();
  subscription = NexoraNet.addRequestListener(handle);
  return NexoraNet.startServer(port);
}

export function stopHosting() {
  subscription?.remove();
  subscription = null;
  NexoraNet.stopServer();
}
