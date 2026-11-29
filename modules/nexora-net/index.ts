import { requireNativeModule } from "expo";

const NexoraNet = requireNativeModule("NexoraNet");

export type DiscoveredDevice = { name: string; host: string; port: number };

export function getLocalIpAddress(): string | null {
  return NexoraNet.getLocalIpAddress();
}

// Resolves with the name actually registered (Android may add " (2)").
export function startAdvertising(name: string, port: number): Promise<string> {
  return NexoraNet.startAdvertising(name, port);
}
export function stopAdvertising(): void {
  NexoraNet.stopAdvertising();
}
export function startDiscovery(): void {
  NexoraNet.startDiscovery();
}
export function stopDiscovery(): void {
  NexoraNet.stopDiscovery();
}

export function addDeviceFoundListener(cb: (d: DiscoveredDevice) => void) {
  return NexoraNet.addListener("onDeviceFound", cb);
}
export function addDeviceLostListener(cb: (d: { name: string }) => void) {
  return NexoraNet.addListener("onDeviceLost", cb);
}
export function addErrorListener(cb: (e: { message: string }) => void) {
  return NexoraNet.addListener("onError", cb);
}
// Starts the HTTP server. Returns the port it is listening on.
export type ServerRequest = {
  id: string;
  method: string;
  path: string;
  query: Record<string, string[]>;
  headers: Record<string, string>;
  body: string;
};

// Starts the HTTP server. Returns the port it is listening on.
export function startServer(port: number): number {
  return NexoraNet.startServer(port);
}

export function respondToRequest(
  id: string,
  status: number,
  body: string,
): void {
  NexoraNet.respondToRequest(id, status, body);
}

export function addRequestListener(cb: (r: ServerRequest) => void) {
  return NexoraNet.addListener("onRequest", (e: any) =>
    cb({
      id: e.id,
      method: e.method,
      path: e.path,
      query: JSON.parse(e.query),
      headers: JSON.parse(e.headers),
      body: e.body,
    }),
  );
}
export function stopServer(): void {
  NexoraNet.stopServer();
}
export function isServerRunning(): boolean {
  return NexoraNet.isServerRunning();
}

// size = null when unknown. The ticket works once and expires after ttlSeconds.
export function registerDownload(
  id: string,
  uri: string,
  name: string,
  size: number | null,
  mime: string,
  ttlSeconds: number,
): void {
  NexoraNet.registerDownload(id, uri, name, size ?? -1, mime, ttlSeconds);
}

export function registerUpload(
  id: string,
  uri: string,
  size: number,
  ttlSeconds: number,
): void {
  NexoraNet.registerUpload(id, uri, size, ttlSeconds);
}

// Name and size (in bytes) of a file chosen with the system picker. size is -1 if unknown.
export function getFileInfo(uri: string): { name: string; size: number } {
  return NexoraNet.getFileInfo(uri);
}

export function uploadFile(
  id: string,
  url: string,
  fileUri: string,
  size: number,
): Promise<{ status: number; body: string }> {
  return NexoraNet.uploadFile(id, url, fileUri, size);
}

export function addUploadProgressListener(
  cb: (e: { id: string; sent: number; total: number }) => void,
) {
  return NexoraNet.addListener("onUploadProgress", cb);
}
