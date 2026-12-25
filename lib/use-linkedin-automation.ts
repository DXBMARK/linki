import { useEffect, useState } from "react";
import { linkiFetch } from "@/lib/app-path";

/** enabled: this server allows LinkedIn reading. server: it may also act by itself through a stored session. pilot: the screens of the client pilot.
 *  sending: messages may leave. providers: outside data services may be asked. */
export interface ServerMode { enabled: boolean; server: boolean; pilot: boolean; sending: boolean; providers: boolean }

let known: ServerMode | null = null;
let asking: Promise<ServerMode | null> | null = null;
/** Asked once per page load; an answer that failed is asked for again. */
function askServer(): Promise<ServerMode | null> {
  asking ??= linkiFetch("/api/linkedin/automation", { cache: "no-store" })
    .then(async res => {
      if (!res.ok) return null;
      const { enabled, server, pilot, sending, providers } = await res.json();
      return (known = { enabled: enabled === true, server: server === true, pilot: pilot === true, sending: sending === true, providers: providers === true });
    })
    .catch(() => null)
    .finally(() => { asking = null; });
  return asking;
}

/** What this server allows. Null until it answers. It answers only people who are signed in, so the sign-in page passes false. */
export function useServerMode(signedIn = true): ServerMode | null {
  const [mode, setMode] = useState<ServerMode | null>(null);
  useEffect(() => {
    if (!signedIn) return;
    let shown = true;
    void (known ? Promise.resolve(known) : askServer()).then(answer => { if (shown && answer) setMode(answer); });
    return () => { shown = false; };
  }, [signedIn]);
  return mode;
}

/** Whether LinkedIn can be read here. False until confirmed. */
export function useLinkedInAutomation(): boolean {
  return useServerMode()?.enabled ?? false;
}
