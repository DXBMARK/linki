import { useEffect, useState } from "react";
import { linkiFetch } from "@/lib/app-path";

/** Whether this server runs LinkedIn automation. False until confirmed. */
export function useLinkedInAutomation(): boolean {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void linkiFetch("/api/linkedin/automation", { cache: "no-store", signal: controller.signal })
      .then(async res => { if (res.ok) setEnabled((await res.json()).enabled === true); })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  return enabled;
}
