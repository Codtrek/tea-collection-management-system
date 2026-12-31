import { Directory, File, Paths } from "expo-file-system";
import * as SQLite from "expo-sqlite";
import { API_URL, ApiError, reportRefusedToken } from "@/app/services/api/client";
import { readSessionValue } from "@/app/services/api/estate-owner.api";
import { getCollectorSession } from "@/utils/collectorSession";

const DB_NAME = "harboost-offline.db";
const EVIDENCE_DIR_NAME = "offline-evidence";
// Multi-MB photos on weak rural connections need time to finish; a premature
// abort sends a photo the server may already have saved into the retry queue.
const DEFAULT_UPLOAD_TIMEOUT_MS = 45_000;
export const PHOTO_TOO_LARGE_MESSAGE =
  "Photo is larger than the 10 MB upload limit. Please retake or compress it.";

export type QueuedPhotoStatus = "pending" | "rejected";

export type UploadResponse = {
  uploadedMediaId?: number;
  publicId: string;
  format: string;
  resourceType: string;
  sha256?: string;
};

export type QueuedPhoto = {
  id: string;
  uri: string;
  fileName: string;
  mimeType: string;
  category: string;
  title: string;
  date: string;
  time: string;
  createdAt: number;
  latitude?: number;
  longitude?: number;
  attempts: number;
  status: QueuedPhotoStatus;
  lastError?: string;
};

type QueuedPhotoRow = {
  id: string;
  owner_key: string;
  uri: string;
  file_name: string;
  mime_type: string;
  category: string;
  title: string;
  date: string;
  time: string;
  created_at: number;
  latitude: number | null;
  longitude: number | null;
  attempts: number;
  status: QueuedPhotoStatus;
  last_error: string | null;
};

export type UploadOrQueueResult =
  | { status: "uploaded"; result: UploadResponse }
  | { status: "queued"; item: QueuedPhoto; reason: string };

export type SyncQueueResult = {
  uploaded: Array<{ id: string; result: UploadResponse }>;
  failed: Array<{ id: string; error: string; retryable: boolean }>;
  remaining: QueuedPhoto[];
};

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

function normalizeImageMime(mimeType?: string, uri?: string): string {
  const normalized = mimeType?.trim().toLowerCase();
  if (normalized && ALLOWED_IMAGE_MIME_TYPES.has(normalized)) {
    return normalized;
  }
  const lowerUri = uri?.toLowerCase() ?? "";
  if (lowerUri.endsWith(".png")) return "image/png";
  if (lowerUri.endsWith(".webp")) return "image/webp";
  return "image/jpeg";
}

function defaultFileName(id: string, mimeType: string): string {
  const ext =
    mimeType === "image/png"
      ? "png"
      : mimeType === "image/webp"
        ? "webp"
        : "jpg";
  return `evidence-${id}.${ext}`;
}

function rowToQueuedPhoto(row: QueuedPhotoRow): QueuedPhoto {
  return {
    id: row.id,
    uri: row.uri,
    fileName: row.file_name,
    mimeType: row.mime_type,
    category: row.category,
    title: row.title,
    date: row.date,
    time: row.time,
    createdAt: row.created_at,
    latitude: typeof row.latitude === "number" ? row.latitude : undefined,
    longitude: typeof row.longitude === "number" ? row.longitude : undefined,
    attempts: row.attempts,
    status: row.status === "rejected" ? "rejected" : "pending",
    lastError: row.last_error ?? undefined,
  };
}

let dbPromise: Promise<SQLite.SQLiteDatabase> | null = null;

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync(DB_NAME);
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS offline_photos (
          id TEXT PRIMARY KEY NOT NULL,
          owner_key TEXT NOT NULL,
          uri TEXT NOT NULL,
          file_name TEXT NOT NULL,
          mime_type TEXT NOT NULL,
          category TEXT NOT NULL,
          title TEXT NOT NULL,
          date TEXT NOT NULL,
          time TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          latitude REAL,
          longitude REAL,
          attempts INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'pending',
          last_error TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_offline_photos_owner_created
          ON offline_photos (owner_key, created_at DESC);
      `);
      // Upgrade existing tables created before status / GPS columns existed.
      const columns = await db.getAllAsync<{ name: string }>(
        `PRAGMA table_info(offline_photos)`,
      );
      const colNames = new Set(columns.map((col) => col.name));
      if (!colNames.has("status")) {
        await db.execAsync(
          `ALTER TABLE offline_photos ADD COLUMN status TEXT NOT NULL DEFAULT 'pending'`,
        );
      }
      if (!colNames.has("latitude")) {
        await db.execAsync(
          `ALTER TABLE offline_photos ADD COLUMN latitude REAL`,
        );
      }
      if (!colNames.has("longitude")) {
        await db.execAsync(
          `ALTER TABLE offline_photos ADD COLUMN longitude REAL`,
        );
      }
      return db;
    })();
  }
  return dbPromise;
}

function getEvidenceDirectory(): Directory {
  const dir = new Directory(Paths.document, EVIDENCE_DIR_NAME);
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

function persistPhotoFile(sourceUri: string, fileName: string): string {
  try {
    const dir = getEvidenceDirectory();
    const destination = new File(dir, fileName);
    if (destination.uri === sourceUri) {
      return sourceUri;
    }
    const source = new File(sourceUri);
    if (!source.exists) {
      return sourceUri;
    }
    if (destination.exists) {
      destination.delete();
    }
    source.copy(destination);
    return destination.uri;
  } catch {
    // Keep the original URI if copying to documentDirectory fails.
    return sourceUri;
  }
}

function deletePersistedPhotoFile(uri: string): void {
  try {
    const dir = new Directory(Paths.document, EVIDENCE_DIR_NAME);
    if (!uri.startsWith(dir.uri)) {
      return;
    }
    const file = new File(uri);
    if (file.exists) {
      file.delete();
    }
  } catch {
    // Best-effort cleanup after upload or dismissal.
  }
}

async function resolveAuthToken(): Promise<string | null> {
  const collector = await getCollectorSession();
  if (collector?.accessToken) {
    return collector.accessToken;
  }
  return readSessionValue("accessToken");
}

async function resolveOwnerKey(): Promise<string> {
  const collector = await getCollectorSession();
  if (collector?.agent?.id !== undefined) {
    return `agent-${collector.agent.id}`;
  }
  const stored = await readSessionValue("user");
  try {
    const user = stored ? (JSON.parse(stored) as { id?: unknown }) : null;
    if (typeof user?.id === "number" || typeof user?.id === "string") {
      return String(user.id);
    }
  } catch {
    // Fallback to anonymous bucket if user JSON is unreadable.
  }
  return "anon";
}

export async function getOfflinePhotoQueue(): Promise<QueuedPhoto[]> {
  try {
    const [db, ownerKey] = await Promise.all([getDb(), resolveOwnerKey()]);
    const rows = await db.getAllAsync<QueuedPhotoRow>(
      `SELECT * FROM offline_photos
       WHERE owner_key = ?
       ORDER BY created_at DESC`,
      [ownerKey],
    );
    return rows.map(rowToQueuedPhoto);
  } catch {
    return [];
  }
}

export async function enqueueOfflinePhoto(item: QueuedPhoto): Promise<void> {
  const [db, ownerKey] = await Promise.all([getDb(), resolveOwnerKey()]);
  await db.runAsync(
    `INSERT OR REPLACE INTO offline_photos
      (id, owner_key, uri, file_name, mime_type, category, title, date, time, created_at, latitude, longitude, attempts, status, last_error)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      item.id,
      ownerKey,
      item.uri,
      item.fileName,
      item.mimeType,
      item.category,
      item.title,
      item.date,
      item.time,
      item.createdAt,
      item.latitude ?? null,
      item.longitude ?? null,
      item.attempts,
      item.status,
      item.lastError ?? null,
    ],
  );
}

export async function removeQueuedPhoto(id: string): Promise<void> {
  const [db, ownerKey] = await Promise.all([getDb(), resolveOwnerKey()]);
  const rows = await db.getAllAsync<{ uri: string }>(
    `SELECT uri FROM offline_photos WHERE id = ? AND owner_key = ?`,
    [id, ownerKey],
  );
  await db.runAsync(
    `DELETE FROM offline_photos WHERE id = ? AND owner_key = ?`,
    [id, ownerKey],
  );
  for (const row of rows) {
    deletePersistedPhotoFile(row.uri);
  }
}

export function isRetryableUploadError(error: unknown): boolean {
  if (error instanceof ApiError) {
    return (
      error.status === 401 ||
      error.status === 408 ||
      error.status === 429 ||
      (typeof error.status === "number" && error.status >= 500)
    );
  }
  if (error instanceof Error) {
    const name = error.name.toLowerCase();
    const message = error.message.toLowerCase();
    return (
      name === "aborterror" ||
      name === "typeerror" ||
      message.includes("network request failed") ||
      message.includes("failed to fetch") ||
      message.includes("timeout") ||
      message.includes("timed out")
    );
  }
  return false;
}

export async function uploadPhotoToServer(
  item: Pick<
    QueuedPhoto,
    "uri" | "fileName" | "mimeType" | "createdAt" | "latitude" | "longitude"
  >,
  token: string,
  timeoutMs = DEFAULT_UPLOAD_TIMEOUT_MS,
): Promise<UploadResponse> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  const formData = new FormData();
  formData.append("file", {
    uri: item.uri,
    name: item.fileName,
    type: item.mimeType,
  } as unknown as Blob);
  formData.append("capturedAt", new Date(item.createdAt).toISOString());

  if (
    typeof item.latitude === "number" &&
    Number.isFinite(item.latitude) &&
    typeof item.longitude === "number" &&
    Number.isFinite(item.longitude)
  ) {
    formData.append("latitude", String(item.latitude));
    formData.append("longitude", String(item.longitude));
  }

  try {
    const response = await fetch(`${API_URL}/uploads`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
      },
      body: formData,
      signal: controller.signal,
    });

    const text = await response.text();
    let payload: unknown;
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        // Non-JSON response handled below.
      }
    }

    if (response.status === 401) await reportRefusedToken(token);
    if (!response.ok) {
      const serverMessage =
        typeof payload === "object" &&
        payload !== null &&
        "message" in payload &&
        (typeof payload.message === "string" || Array.isArray(payload.message))
          ? payload.message
          : null;
      // 413 is permanent (never retried): say plainly what to do, unless the
      // server already named the limit (proxies send generic text or HTML).
      if (response.status === 413) {
        const specific =
          typeof serverMessage === "string" && /10\s?MB/i.test(serverMessage);
        throw new ApiError(
          specific ? serverMessage : PHOTO_TOO_LARGE_MESSAGE,
          413,
        );
      }
      throw new ApiError(
        serverMessage ?? `Upload failed with status ${response.status}.`,
        response.status,
      );
    }

    if (
      typeof payload !== "object" ||
      payload === null ||
      !("publicId" in payload) ||
      typeof payload.publicId !== "string"
    ) {
      throw new ApiError(
        "Invalid upload response from server.",
        response.status,
      );
    }

    return payload as UploadResponse;
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new Error(
        "Upload timed out due to slow or insufficient bandwidth.",
      );
    }
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function uploadOrQueuePhoto(input: {
  id: string;
  uri: string;
  mimeType?: string;
  fileName?: string;
  category: string;
  title: string;
  date: string;
  time: string;
  latitude?: number;
  longitude?: number;
  timeoutMs?: number;
}): Promise<UploadOrQueueResult> {
  const mimeType = normalizeImageMime(input.mimeType, input.uri);
  const fileName = input.fileName ?? defaultFileName(input.id, mimeType);
  const item: QueuedPhoto = {
    id: input.id,
    uri: input.uri,
    mimeType,
    fileName,
    category: input.category,
    title: input.title,
    date: input.date,
    time: input.time,
    createdAt: Date.now(),
    latitude: input.latitude,
    longitude: input.longitude,
    attempts: 0,
    status: "pending",
  };

  const token = await resolveAuthToken();
  if (!token) {
    throw new ApiError("Please sign in before uploading photo evidence.", 401);
  }

  try {
    const result = await uploadPhotoToServer(item, token, input.timeoutMs);
    return { status: "uploaded", result };
  } catch (error) {
    if (!isRetryableUploadError(error)) {
      throw error;
    }
    if (error instanceof ApiError && error.status === 401) {
      throw error;
    }
    const reason =
      error instanceof Error ? error.message : "No sufficient connection.";
    const permanentUri = persistPhotoFile(input.uri, fileName);
    const queuedItem: QueuedPhoto = {
      ...item,
      uri: permanentUri,
      attempts: 1,
      status: "pending",
      lastError: reason,
    };
    await enqueueOfflinePhoto(queuedItem);
    return { status: "queued", item: queuedItem, reason };
  }
}

let syncInFlight: Promise<SyncQueueResult> | null = null;

export async function syncOfflinePhotoQueue(
  timeoutMs = DEFAULT_UPLOAD_TIMEOUT_MS,
): Promise<SyncQueueResult> {
  if (syncInFlight) {
    return syncInFlight;
  }

  syncInFlight = (async () => {
    const allItems = await getOfflinePhotoQueue();
    const pendingItems = allItems.filter((item) => item.status === "pending");
    if (pendingItems.length === 0) {
      return { uploaded: [], failed: [], remaining: allItems };
    }

    const token = await resolveAuthToken();
    if (!token) {
      return {
        uploaded: [],
        failed: pendingItems.map((q) => ({
          id: q.id,
          error: "Sign in required to retry upload.",
          retryable: true,
        })),
        remaining: allItems,
      };
    }

    const uploaded: Array<{ id: string; result: UploadResponse }> = [];
    const failed: Array<{ id: string; error: string; retryable: boolean }> = [];
    const [db, ownerKey] = await Promise.all([getDb(), resolveOwnerKey()]);

    for (const item of pendingItems) {
      try {
        const result = await uploadPhotoToServer(item, token, timeoutMs);
        uploaded.push({ id: item.id, result });
        await db.runAsync(
          `DELETE FROM offline_photos WHERE id = ? AND owner_key = ?`,
          [item.id, ownerKey],
        );
        deletePersistedPhotoFile(item.uri);
      } catch (error) {
        const isAuthError = error instanceof ApiError && error.status === 401;
        const retryable = isRetryableUploadError(error);
        const message = isAuthError
          ? "Session expired. Sign in again to upload this photo."
          : error instanceof Error
            ? error.message
            : "Upload failed.";
        failed.push({ id: item.id, error: message, retryable });

        if (retryable) {
          await db.runAsync(
            `UPDATE offline_photos
             SET attempts = attempts + 1, status = 'pending', last_error = ?
             WHERE id = ? AND owner_key = ?`,
            [message, item.id, ownerKey],
          );
          // Connection is still weak or session expired; keep remaining items pending.
          break;
        }

        // Keep rejected items visible with the server reason until the user dismisses them.
        await db.runAsync(
          `UPDATE offline_photos
           SET attempts = attempts + 1, status = 'rejected', last_error = ?
           WHERE id = ? AND owner_key = ?`,
          [message, item.id, ownerKey],
        );
      }
    }

    const remaining = await getOfflinePhotoQueue();
    return { uploaded, failed, remaining };
  })();

  try {
    return await syncInFlight;
  } finally {
    syncInFlight = null;
  }
}
