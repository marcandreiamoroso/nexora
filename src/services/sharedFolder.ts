import { Directory, File } from "expo-file-system";
import Storage from "expo-sqlite/kv-store";
import { listEntries } from "./fileService";

// Must match the key used by the Files tab.
export const ROOT_KEY = "sharedRootUri";

export class SharedError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
  }
}

export function getSharedRoot(): Directory | null {
  const uri = Storage.getItemSync(ROOT_KEY);
  if (!uri) return null;
  try {
    return new Directory(uri);
  } catch {
    return null;
  }
}

// Turns a client-supplied path like "Photos/2024" into the real folder.
// It only ever follows folders that really exist inside the shared folder.
export function resolveFolder(relPath: string): {
  dir: Directory;
  segments: string[];
} {
  const root = getSharedRoot();
  if (!root) throw new SharedError(409, "no_shared_folder");

  const segments = relPath.split("/").filter((s) => s.length > 0);
  let dir = root;
  for (const seg of segments) {
    if (seg === "." || seg === ".." || /[\\/]/.test(seg))
      throw new SharedError(400, "bad_path");
    const match = listEntries(dir).find((e) => e.isDirectory && e.name === seg);
    if (!match) throw new SharedError(404, "not_found");
    dir = new Directory(match.uri);
  }
  return { dir, segments };
}

export function listShared(relPath: string) {
  const { dir, segments } = resolveFolder(relPath);
  return {
    path: segments.join("/"),
    entries: listEntries(dir).map((e) => ({
      name: e.name,
      isDirectory: e.isDirectory,
      size: e.size,
    })),
  };
}

// Finds one file inside the shared folder. Same rule as folders: we only follow real names.
export function resolveFile(relPath: string) {
  const segments = relPath.split("/").filter((s) => s.length > 0);
  const name = segments.pop();
  if (!name || name === "." || name === ".." || /[\\/]/.test(name))
    throw new SharedError(400, "bad_path");

  const { dir } = resolveFolder(segments.join("/"));
  const match = listEntries(dir).find((e) => !e.isDirectory && e.name === name);
  if (!match) throw new SharedError(404, "not_found");

  let mime = "application/octet-stream";
  try {
    mime = new File(match.uri).type || mime;
  } catch {
    // keep the generic type
  }
  return { uri: match.uri, name: match.name, size: match.size, mime };
}
