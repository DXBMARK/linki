import { useEffect, useState } from "react";

export interface BrowserLead { url: string; name: string; title: string | null; company: string | null; location: string | null; degree: number | null }
export interface BrowserImportResult { leads: BrowserLead[]; total: number; page: number; error?: string }
export interface BrowserStatsResult { profile: string; connections: number; pending: number; profile_views: number; error?: string }
export interface BrowserImportProgress { step: "sign-in" | "contract" | "reading"; count?: number; total?: number; page?: number }
/** stats: this version of the extension can also read the account's counters. */
export interface LinkiExtension { version: string; stats?: boolean }

type ExtensionMessage = { from: "linki-extension" } & (
  | ({ type: "ready" } & LinkiExtension)
  | ({ type: "progress" } & BrowserImportProgress)
  | ({ type: "done" } & (BrowserImportResult | BrowserStatsResult)));

function listen(onMessage: (message: ExtensionMessage) => void): () => void {
  const handler = (event: MessageEvent) => {
    if (event.source === window && event.origin === window.location.origin && event.data?.from === "linki-extension") onMessage(event.data);
  };
  window.addEventListener("message", handler);
  return () => window.removeEventListener("message", handler);
}
const tell = (message: object) => window.postMessage({ from: "linki-page", ...message }, window.location.origin);

/** The Linki extension, when it is running in this browser. Checked again each time `asking` turns on. */
export function useLinkiExtension(asking: boolean): LinkiExtension | null {
  const [extension, setExtension] = useState<LinkiExtension | null>(null);
  useEffect(() => {
    if (!asking) return;
    const stop = listen(message => { if (message.type === "ready") setExtension({ version: message.version, stats: message.stats }); });
    tell({ type: "ping" });
    return stop;
  }, [asking]);
  return extension;
}

function ask<Result>(request: object, onProgress: (progress: BrowserImportProgress) => void): Promise<Result> {
  return new Promise(resolve => {
    const stop = listen(message => {
      if (message.type === "progress") onProgress(message);
      if (message.type === "done") { stop(); resolve(message as Result); }
    });
    tell(request);
  });
}

/** Has the extension read a lead list in this browser's own LinkedIn tab. */
export const importInBrowser = (url: string, limit: number, onProgress: (progress: BrowserImportProgress) => void) =>
  ask<BrowserImportResult>({ type: "import", url, limit }, onProgress);

/** Has the extension read whose LinkedIn is signed in to this browser, and that account's counters. */
export const statsInBrowser = (onProgress: (progress: BrowserImportProgress) => void) => ask<BrowserStatsResult>({ type: "stats" }, onProgress);
