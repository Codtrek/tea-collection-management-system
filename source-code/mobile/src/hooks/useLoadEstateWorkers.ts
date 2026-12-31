import { useCallback, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";

import { getErrorMessages } from "@/app/services/api/client";
import { isBackendEstate, loadEstateWorkers } from "@/data/estateWorkers";
import { isNetworkError } from "@/hooks/useOwnerData";

export function workerErrorMessage(cause: unknown, fallback: string): string {
  return isNetworkError(cause)
    ? "No connection. Try again when you're back online."
    : getErrorMessages(cause, fallback).join("\n");
}

/** Refreshes the estate's workers whenever the screen gets focus; read them with `useSavedEstateWorkers`. */
export function useLoadEstateWorkers(estateId: string | undefined) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  /** Bumped on every load and on blur, so only the latest load updates the screen. */
  const latest = useRef(0);

  const load = useCallback(() => {
    const current = ++latest.current;
    setError("");
    if (!isBackendEstate(estateId)) {
      setLoading(false);
      return;
    }
    setLoading(true);
    loadEstateWorkers(estateId).catch((cause: unknown) => {
      if (latest.current === current) setError(workerErrorMessage(cause, "Could not load the workers."));
    }).finally(() => {
      if (latest.current === current) setLoading(false);
    });
  }, [estateId]);

  useFocusEffect(useCallback(() => {
    load();
    return () => { latest.current += 1; };
  }, [load]));

  return { loading, error, retry: load };
}
