import type { FileEntry } from "@/types/files";
import { Directory, File, Paths } from "expo-file-system";
import Storage from "expo-sqlite/kv-store";
import { listEntries, uniqueName } from "./fileService";

const SAVE_KEY = "saveDirUri";

// Downloads land in the app's private storage first.
export function receivedDir(): Directory {
  const dir = new Directory(Paths.document, "Nexora Received");
  if (!dir.exists) dir.create();
  return dir;
}

// The name comes from another phone, so never trust it.
export function safeFileName(raw: string): string {
  let n = raw.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").trim();
  n = n.replace(/^\.+/, "_");
  if (!n) n = "file";
  return n.slice(0, 120);
}

export function newReceivedFile(rawName: string): File {
  const dir = receivedDir();
  return new File(dir, uniqueName(dir, safeFileName(rawName)));
}

export function listReceived(): FileEntry[] {
  return listEntries(receivedDir()).filter((e) => !e.isDirectory);
}

export function getSaveDir(): Directory | null {
  const uri = Storage.getItemSync(SAVE_KEY);
  if (!uri) return null;
  try {
    return new Directory(uri);
  } catch {
    return null;
  }
}

// Returns null if the user closes the picker without choosing.
export async function chooseSaveDir(): Promise<Directory | null> {
  try {
    const dir = await Directory.pickDirectoryAsync();
    Storage.setItemSync(SAVE_KEY, dir.uri);
    return dir;
  } catch {
    return null;
  }
}

// Copies a received file into a visible folder, checks it, then removes the private copy.
export async function saveReceived(
  entry: FileEntry,
  dest: Directory,
): Promise<string> {
  const finalName = uniqueName(dest, entry.name);
  let file = new File(entry.uri);

  // If the name is already taken in the destination, rename our private copy first.
  if (finalName !== entry.name) {
    file.rename(finalName);
    file = new File(receivedDir(), finalName);
  }

  const removePartial = () => {
    try {
      const partial = listEntries(dest).find(
        (e) => !e.isDirectory && e.name === finalName,
      );
      if (partial) new File(partial.uri).delete();
    } catch {
      // nothing more we can do
    }
  };

  try {
    await file.copy(dest);
  } catch (e) {
    removePartial();
    throw e;
  }

  // Check the copy before touching the original.
  const copied = listEntries(dest).find(
    (e) => !e.isDirectory && e.name === finalName,
  );
  if (!copied)
    throw new Error("The copy could not be found in the destination folder");
  if (entry.size != null && copied.size != null && copied.size !== entry.size) {
    removePartial();
    throw new Error("The copy is incomplete, so the original was kept");
  }

  file.delete();
  return finalName;
}

export function deleteReceived(entry: FileEntry): void {
  new File(entry.uri).delete();
}
