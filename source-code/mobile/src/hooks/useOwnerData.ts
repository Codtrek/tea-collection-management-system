import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { useFocusEffect } from "expo-router";

import { getErrorMessages } from "@/app/services/api/client";
import { readCache, writeCache } from "@/utils/ownerCache";

/** Retry delays while the server can't be reached: 5 s, 15 s, then every 30 s. */
export const RETRY_DELAYS_MS = [5_000, 15_000, 30_000];

/** `fetch` throws a TypeError when there is no connection; an HTTP error is an ApiError. */
export function isNetworkError(error: unknown): boolean {
  return error instanceof TypeError;
}

export interface OwnerData<T> {
  data: T | undefined;
  /** When `data` last came from the server (ms since epoch). */
  savedAt: number | undefined;
  loading: boolean;
  /** The last attempt couldn't reach the server; `data` is the last known copy. */
  offline: boolean;
  /** An answer from the server that wasn't a success (shown as an error, not as "offline"). */
  error: string;
  refresh: () => void;
  /** Replace the data after a successful write (and keep the copy for offline use). */
  update: (data: T) => void;
}

/**
 * `fetcher` must be stable (a module-level function), or every render starts a new load.
 *
 * Owner screens' reads: show the cached copy at once, then fetch. With no signal the cached copy
 * stays, `offline` is set, and it retries while the screen is focused and whenever the app comes
 * back to the foreground.
 */
export function useOwnerData<T>(key: string, fetcher: () => Promise<T>): OwnerData<T> {
  const [data, setData] = useState<T>();
  const [savedAt, setSavedAt] = useState<number>();
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState("");
  const [focused, setFocused] = useState(false);
  const failures = useRef(0);
  /** Bumped on every focus and blur: a load from an earlier visit is ignored. */
  const visit = useRef(0);

  const load = useCallback(async (isCurrent: () => boolean) => {
    setLoading(true);
    try {
      const fresh = await fetcher();
      if (!isCurrent()) return;
      const now = Date.now();
      failures.current = 0;
      setData(fresh);
      setSavedAt(now);
      setOffline(false);
      setError("");
      void writeCache(key, fresh, now);
    } catch (cause) {
      if (!isCurrent()) return;
      if (isNetworkError(cause)) {
        failures.current += 1;
        setOffline(true);
        setError("");
      } else {
        setOffline(false);
        setError(getErrorMessages(cause, "Could not load this page.").join("\n"));
      }
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [key, fetcher]);

  /** Load again within the current visit (Retry, the retry timer, back in the foreground). */
  const refresh = useCallback(() => {
    const current = visit.current;
    void load(() => visit.current === current);
  }, [load]);

  // on focus: the cached copy first, then the server
  useFocusEffect(useCallback(() => {
    const current = ++visit.current;
    const isCurrent = () => visit.current === current;
    setFocused(true);
    void readCache<T>(key).then((cached) => {
      if (!isCurrent() || !cached) return;
      setData((previous) => previous ?? cached.data);
      setSavedAt((previous) => previous ?? cached.savedAt);
    });
    void load(isCurrent);
    return () => {
      visit.current += 1;
      setFocused(false);
    };
  }, [key, load]));

  // with no signal: try again after 5 s, 15 s, then every 30 s while the screen is open
  useEffect(() => {
    if (!offline || !focused || loading) return;
    const delay = RETRY_DELAYS_MS[Math.min(Math.max(failures.current, 1) - 1, RETRY_DELAYS_MS.length - 1)];
    const timer = setTimeout(refresh, delay);
    return () => clearTimeout(timer);
  }, [offline, focused, loading, refresh]);

  // back in the foreground: refresh
  useEffect(() => {
    if (!focused) return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => subscription.remove();
  }, [focused, refresh]);

  const update = useCallback((next: T) => {
    const now = Date.now();
    setData(next);
    setSavedAt(now);
    void writeCache(key, next, now);
  }, [key]);

  return { data, savedAt, loading, offline, error, refresh, update };
}
