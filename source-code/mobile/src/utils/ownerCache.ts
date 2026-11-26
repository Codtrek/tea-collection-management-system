import AsyncStorage from "@react-native-async-storage/async-storage";

import { readSessionValue } from "@/app/services/api/estate-owner.api";

/**
 * The owner app's last known server state, kept per signed-in user so the app can still show an
 * estate's status with no signal. Only reads are cached: requests are never queued offline.
 */
const PREFIX = "owner-cache:v1:";

export interface CachedValue<T> {
  data: T;
  /** When this copy came from the server (ms since epoch). */
  savedAt: number;
}

async function userKey(key: string): Promise<string> {
  const stored = await readSessionValue("user");
  let id = "anon";
  try {
    const user = stored ? (JSON.parse(stored) as { id?: unknown }) : null;
    if (typeof user?.id === "number" || typeof user?.id === "string") {
      id = String(user.id);
    }
  } catch {
    // an unreadable saved user just means no per-user cache
  }
  return `${PREFIX}${id}:${key}`;
}

export async function readCache<T>(key: string): Promise<CachedValue<T> | null> {
  try {
    const raw = await AsyncStorage.getItem(await userKey(key));
    if (!raw) return null;
    const value = JSON.parse(raw) as CachedValue<T>;
    return typeof value?.savedAt === "number" ? value : null;
  } catch {
    return null;
  }
}

export async function writeCache<T>(key: string, data: T, savedAt = Date.now()) {
  try {
    await AsyncStorage.setItem(
      await userKey(key),
      JSON.stringify({ data, savedAt } satisfies CachedValue<T>),
    );
  } catch {
    // a full or unavailable store only costs the offline copy
  }
}

/** Forget every owner's cached state (on sign-out). */
export async function clearOwnerCache() {
  try {
    const keys = await AsyncStorage.getAllKeys();
    const ours = keys.filter((key) => key.startsWith(PREFIX));
    if (ours.length > 0) await AsyncStorage.multiRemove(ours);
  } catch {
    // nothing to clear
  }
}
