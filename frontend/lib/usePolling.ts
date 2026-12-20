"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";

/** Charge une ressource puis la rafraîchit périodiquement. En cas d'erreur,
 *  on garde la dernière donnée reçue et on signale qu'elle est obsolète. */
export function usePolling<T>(path: string | null, intervalMs = 60_000) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const load = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    try {
      const d = await api<T>(path);
      setData(d);
      setError(null);
      setUpdatedAt(new Date());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    setData(null);
    load();
    if (intervalMs > 0) {
      timer.current = setInterval(() => {
        if (document.visibilityState === "visible") load();
      }, intervalMs);
    }
    return () => {
      if (timer.current) clearInterval(timer.current);
    };
  }, [load, intervalMs]);

  return { data, error, loading, updatedAt, reload: load, stale: !!error && !!data };
}
