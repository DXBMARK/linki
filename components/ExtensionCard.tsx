import Link from "next/link";
import { useEffect, type ReactNode } from "react";
import { RiDownload2Line } from "react-icons/ri";
import { linkiPath } from "@/lib/app-path";
import { compareVersions, EXTENSION_MINIMUM, extensionState, type ExtensionRelease, type ExtensionState } from "@/lib/extension-version";
import { lastExtension, type LinkiExtension } from "@/lib/use-browser-import";
import { useGuides, watchTime } from "@/lib/use-guides";

export type ExtensionTone = "ok" | "ask" | "bad" | "off";
type Seen = LinkiExtension | null | undefined;
type Release = ExtensionRelease | null | undefined;
const TITLE: Record<ExtensionState, [ExtensionTone, string]> = {
  looking: ["off", "Looking for it"],
  missing: ["ask", "Not running in this browser"],
  disabled: ["ask", "Installed, but not turned on"],
  current: ["ok", "Up to date"],
  available: ["ask", "Update available"],
  required: ["bad", "Update required"],
  incompatible: ["bad", "Does not fit this Linki"],
  unchecked: ["ask", "Running. Updates could not be checked"],
};
const NOTES = "https://github.com/DXBMARK/linki/releases";

/** One short answer for the whole card: how it stands with the extension in this browser. */
export function extensionTitle(seen: Seen, release: Release): { tone: ExtensionTone; text: string } {
  if (seen?.twice) return { tone: "bad", text: "Two versions are running" };
  const [tone, text] = TITLE[extensionState(seen, release)];
  return { tone, text };
}

const BUTTON = "min-h-9 px-4 rounded-lg border text-sm font-medium inline-flex items-center justify-center gap-1.5 transition-colors";
const MAIN = `${BUTTON} border-primary bg-primary text-primary-content hover:bg-primary/90`, PLAIN = `${BUTTON} border-(--control-border) bg-base-200 text-base-content hover:border-base-content`;

/** The extension in this browser and the one this Linki hands out. The same card stands in Setup and in Settings, Integrations. */
export default function ExtensionCard({ seen, release, accounts, ask }: { seen: Seen; release: Release; accounts: { name: string; li_profile: string | null }[]; ask: () => void }) {
  const film = useGuides().find(f => f.id === "02-Chrome-Extension");
  const state = extensionState(seen, release), fresh = state === "missing", renew = seen?.twice || ["available", "required", "incompatible"].includes(state);
  const newer = seen && release && (compareVersions(seen.version, release.latest) ?? 0) > 0;
  // From 1.5.0 on every package has the same identity, so a new one takes the place of the old one. An earlier one would stay beside it.
  const early = Boolean(seen && (seen.twice || (compareVersions(seen.version, "1.5.0") ?? -1) < 0));
  // Whoever installs it or turns it on in another tab comes back to a page that knows it.
  const waiting = seen !== undefined && !(seen?.current && seen.on !== false);
  useEffect(() => {
    if (!waiting) return;
    const back = () => { if (document.visibilityState === "visible") ask(); };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [waiting, ask]);
  const linked = accounts.filter(a => a.li_profile), before = fresh ? lastExtension() : null;
  const words: Record<ExtensionState, ReactNode> = {
    looking: "Asking the extension and this Linki.",
    missing: <>{before ? <>This browser last had version {before}. </> : null}Linki cannot see an extension that is not installed or that is turned off on Chrome&apos;s Extensions page. If it is listed there, turn it on. If not, download it below.</>,
    disabled: "It reads nothing until you agree to it. Choose the Linki icon in Chrome's toolbar, then Read and decide. Linki looks again when you come back to this tab.",
    current: newer ? "This version is newer than the one this Linki hands out, and both work together." : "There is nothing to do.",
    available: "Your version still works. Update it when you have a minute.",
    required: "This version can no longer read LinkedIn. Lists and numbers wait until it is updated.",
    incompatible: "This version and this Linki do not understand each other. Install the one below.",
    unchecked: "Your version works. This Linki could not say which version is the newest. Check again in a minute.",
  };
  const rows: [string, ReactNode][] = [
    ["Installed version", seen === undefined ? "Looking" : seen === null ? "None found" : seen.version],
    ["Latest version", release === undefined ? "Checking" : release === null ? "Could not be checked" : release.latest],
    ["Oldest version that works", release?.minimum ?? EXTENSION_MINIMUM],
    ["Fits this Linki", !seen ? "Not known yet" : state === "required" ? "No, it is too old" : state === "incompatible" ? "No" : "Yes"],
    ["Turned on", !seen ? "Not known" : seen.on === true ? "Yes" : seen.on === false ? "No, not agreed to yet" : "This version does not say"],
    ["Connection to this page", seen === undefined ? "Looking" : seen === null ? "No answer" : "Answers"],
    ["LinkedIn account", accounts.length === 0 ? <Link key="add" className="link link-primary" href="/settings?tab=linkedin">None yet. Add one</Link> : linked.length === 0 ? "Not linked to a profile yet" : linked.map(a => `linkedin.com/in/${a.li_profile}`).join(", ")],
    ...(release?.host ? [["Made for", release.host]] as [string, ReactNode][] : []),
  ];
  return (
    <div className="space-y-4 text-sm" data-extension-state={seen?.twice ? "twice" : state}>
      <p role="status" className="text-base-content">{seen?.twice ? "Two Linki extensions answer in this browser, and every read would run twice. Remove the older one on Chrome's Extensions page, then check again." : words[state]}</p>
      <dl className="grid grid-cols-2 sm:grid-cols-[max-content_minmax(0,1fr)] gap-x-5 gap-y-1">
        {rows.map(([name, value]) => <div key={name} className="contents"><dt className="text-base-content/70">{name}</dt><dd className="text-base-content wrap-anywhere tabular-nums">{value}</dd></div>)}
      </dl>
      <div className="flex flex-wrap gap-2">
        {release && <a className={fresh || renew ? MAIN : PLAIN} href={linkiPath("/api/extension/download")} download={release.file}><RiDownload2Line size={16} aria-hidden />Download version {release.latest}</a>}
        <button type="button" className={PLAIN} onClick={ask}>Check again</button>
        {film && <Link className={PLAIN} href={`/guides?film=${film.id}`}>Watch how, {watchTime(film.seconds)}</Link>}
      </div>
      {release && <div className="space-y-1">
        <details open={fresh && !before}>
          <summary className="cursor-pointer w-fit font-medium py-1 text-base-content">How to install it</summary>
          <ol className="list-decimal pl-5 mt-1 space-y-1.5 max-w-prose">
            <li>Choose Download, then open the ZIP file so that it becomes a folder. Put the folder where it can stay: Chrome reads the extension from it.</li>
            <li>Open Chrome&apos;s menu, then Extensions, then Manage extensions. Turn on Developer mode, at the top right.</li>
            <li>Choose Load unpacked and select the folder.</li>
            <li>The extension opens its own page. Read it, then choose Agree and turn on.{!release.host && " It asks for the address of your Linki first."}</li>
            <li>Come back to this tab. Linki looks again by itself.</li>
          </ol>
          <p className="mt-2 max-w-prose text-base-content/70">It needs Chrome 120 or later. Chrome may remind you that it comes from outside its store: that is Chrome&apos;s own notice, and it is right. On a computer your organisation manages, Developer mode can be locked. Ask your administrator.</p>
        </details>
        <details open={renew}>
          <summary className="cursor-pointer w-fit font-medium py-1 text-base-content">How to update it</summary>
          <ol className="list-decimal pl-5 mt-1 space-y-1.5 max-w-prose">
            <li>Download the new version and open the ZIP file.</li>
            {early && <li>On Chrome&apos;s Extensions page, choose Remove on the old Linki extension. This is needed once, for versions before 1.5.0.</li>}
            <li>On the same page, choose Load unpacked and select the new folder.{!early && " It takes the place of the old one, and stays turned on."}</li>
            {early && <li>Agree and turn it on again on the page that opens. Your lists and accounts are kept in Linki.</li>}
            <li>Come back to this tab and choose Check again.</li>
          </ol>
        </details>
        <details>
          <summary className="cursor-pointer w-fit font-medium py-1 text-base-content">Check the file</summary>
          <p className="mt-1 wrap-anywhere">{release.file}<br /><span className="text-base-content/70">SHA-256</span> <span className="font-mono text-xs">{release.sha256}</span></p>
          <p className="mt-1"><a className="link link-primary" href={NOTES} target="_blank" rel="noopener noreferrer">Release notes on GitHub</a>. The file there works for any address, so its checksum is another one.</p>
        </details>
      </div>}
    </div>
  );
}
