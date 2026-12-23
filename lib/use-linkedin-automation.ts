import { useEffect, useState } from "react";
import { linkiFetch } from "@/lib/app-path";

/** enabled: this server allows LinkedIn reading. pilot: only what the client pilot covers. */
export interface ServerMode { enabled: boolean; pilot: boolean }

/** What this server allows. Null until it answers. */
export function useServerMode(): ServerMode | null {
  const [mode, setMode] = useState<ServerMode | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void linkiFetch("/api/linkedin/automation", { cache: "no-store", signal: controller.signal })
      .then(async res => { if (res.ok) { const { enabled, pilot } = await res.json(); setMode({ enabled: enabled === true, pilot: pilot === true }); } })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  return mode;
}

/** Whether this server runs LinkedIn automation. False until confirmed. */
export function useLinkedInAutomation(): boolean {
  return useServerMode()?.enabled ?? false;
}
