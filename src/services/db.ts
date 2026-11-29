import * as SQLite from 'expo-sqlite';

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

export function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync('nexora.db');
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS trusted_devices (
          id TEXT PRIMARY KEY NOT NULL,
          name TEXT NOT NULL,
          token_hash TEXT NOT NULL,
          can_browse INTEGER NOT NULL DEFAULT 1,
          can_download INTEGER NOT NULL DEFAULT 1,
          can_upload INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          last_seen INTEGER
        );
        CREATE TABLE IF NOT EXISTS paired_hosts (
          id TEXT PRIMARY KEY NOT NULL,
          name TEXT NOT NULL,
          token TEXT NOT NULL,
          last_host TEXT,
          last_port INTEGER,
          created_at INTEGER NOT NULL
        );
      `);
      return db;
    })();
  }
  return dbPromise;
}