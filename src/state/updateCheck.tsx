import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { useAppState } from "./appStore";

export interface AvailableUpdate {
  version: string;
  releaseUrl: string;
  notes: string | null;
}

export type UpdateCheckStatus = "idle" | "checking" | "available" | "current" | "error";

interface UpdateCheckValue {
  status: UpdateCheckStatus;
  available: AvailableUpdate | null;
  error: string | null;
  lastCheckedAt: number | null;
  checkNow: () => Promise<void>;
}

// Six hours keeps unauthenticated GitHub API use well below the rate limit.
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
// Settings are saved asynchronously; let that write land before Rust reads the
// persisted toggle for the first check.
const FIRST_CHECK_DELAY_MS = 500;

const UpdateCheckContext = createContext<UpdateCheckValue | null>(null);

function inTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/**
 * Owns the update schedule. Both the schedule and the Rust command are gated
 * by the persisted setting, so turning it off stops requests immediately.
 */
export function UpdateCheckProvider({ children }: { children: ReactNode }) {
  const { settingsReady, settings } = useAppState();
  const enabled = settingsReady && settings.checkForUpdates;
  const [status, setStatus] = useState<UpdateCheckStatus>("idle");
  const [available, setAvailable] = useState<AvailableUpdate | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null);
  const runIdRef = useRef(0);

  const runCheck = useCallback(async () => {
    if (!enabled || !inTauriRuntime()) return;
    const runId = ++runIdRef.current;
    setStatus("checking");
    setError(null);
    try {
      const result = await invoke<AvailableUpdate | null>("check_for_updates");
      if (runId !== runIdRef.current) return;
      setAvailable(result);
      setStatus(result ? "available" : "current");
      setLastCheckedAt(Date.now());
    } catch (err) {
      if (runId !== runIdRef.current) return;
      setAvailable(null);
      setError(err instanceof Error ? err.message : String(err));
      setStatus("error");
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) {
      // Invalidate any in-flight check so a late response cannot show up
      // after the user turned automatic checks off.
      runIdRef.current += 1;
      setStatus("idle");
      setAvailable(null);
      setError(null);
      setLastCheckedAt(null);
      return;
    }
    const firstCheck = window.setTimeout(() => void runCheck(), FIRST_CHECK_DELAY_MS);
    const timer = window.setInterval(() => void runCheck(), CHECK_INTERVAL_MS);
    return () => {
      window.clearTimeout(firstCheck);
      window.clearInterval(timer);
    };
  }, [enabled, runCheck]);

  const value = useMemo<UpdateCheckValue>(
    () => ({ status, available, error, lastCheckedAt, checkNow: runCheck }),
    [status, available, error, lastCheckedAt, runCheck]
  );

  return <UpdateCheckContext.Provider value={value}>{children}</UpdateCheckContext.Provider>;
}

export function useUpdateCheck(): UpdateCheckValue {
  const value = useContext(UpdateCheckContext);
  if (!value) throw new Error("useUpdateCheck must be used inside UpdateCheckProvider");
  return value;
}
