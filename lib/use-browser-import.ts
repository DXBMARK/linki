import { useEffect, useState } from "react";

export interface BrowserLead { url: string; name: string; title: string | null; company: string | null; location: string | null; degree: number | null }
export interface BrowserImportResult { leads: BrowserLead[]; total: number; page: number; error?: string }
export interface BrowserImportProgress { step: "sign-in" | "contract" | "reading"; count?: number; total?: number; page?: number }

type ExtensionMessage = { from: "linki-extension" } & (
  | { type: "ready"; version: string }
  | ({ type: "progress" } & BrowserImportProgress)
  | ({ type: "done" } & BrowserImportResult));

function listen(onMessage: (message: ExtensionMessage) => void): () => void {
  const handler = (event: MessageEvent) => {
    if (event.source === window && event.origin === window.location.origin && event.data?.from === "linki-extension") onMessage(event.data);
  };
  window.addEventListener("message", handler);
  return () => window.removeEventListener("message", handler);
}
const tell = (message: object) => window.postMessage({ from: "linki-page", ...message }, window.location.origin);

/** Whether the Linki extension is running in this browser. Checked again each time `asking` turns on. */
export function useLinkiExtension(asking: boolean): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!asking) return;
    const stop = listen(message => { if (message.type === "ready") setReady(true); });
    tell({ type: "ping" });
    return stop;
  }, [asking]);
  return ready;
}

/** Has the extension read a lead list in this browser's own LinkedIn tab. */
export function importInBrowser(url: string, limit: number, onProgress: (progress: BrowserImportProgress) => void): Promise<BrowserImportResult> {
  return new Promise(resolve => {
    const stop = listen(message => {
      if (message.type === "progress") onProgress(message);
      if (message.type === "done") { stop(); resolve(message); }
    });
    tell({ type: "import", url, limit });
  });
}
