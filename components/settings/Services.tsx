import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { linkiFetch } from "@/lib/app-path";
import { useLinkiExtension } from "@/lib/use-browser-import";
import type { SetupState } from "@/pages/api/setup";

const TONE = { on: "bg-success/15 text-success", ask: "bg-warning/15 text-warning", off: "bg-base-300 text-base-content" };

function Service({ name, state, tone, children }: { name: string; state: string; tone: keyof typeof TONE; children: ReactNode }) {
  return (
    <li className="p-4 border-b border-base-300 last:border-b-0 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="font-medium">{name}</h2>
        <span className={`px-2 py-0.5 rounded text-xs font-medium ${TONE[tone]}`}>{state}</span>
      </div>
      <div className="mt-1 text-base-content/70 max-w-prose">{children}</div>
    </li>
  );
}

/** Every service behind Linki, what it does and whether it works now. Nothing here has to be opened to use Linki. */
export default function Services() {
  const [setup, setSetup] = useState<SetupState | null>(null);
  const [official, setOfficial] = useState<{ configured: boolean; receipts: unknown[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const { extension } = useLinkiExtension();
  useEffect(() => {
    linkiFetch("/api/setup", { cache: "no-store" }).then(async res => { if (!res.ok) throw new Error(); setSetup(await res.json()); }).catch(() => setFailed(true));
    linkiFetch("/api/linkedin/connect", { cache: "no-store" }).then(async res => { if (res.ok) setOfficial(await res.json()); }).catch(() => {});
  }, []);
  if (failed) return <p role="alert" className="text-sm">The services could not be checked. Reload the page to try again.</p>;
  if (!setup) return <p className="text-sm text-base-content/70"><span className="loading loading-spinner loading-xs" /> Checking the services…</p>;
  const { finder, reading, pilot } = setup;
  return (
    <section aria-label="Services">
      <p className="text-sm text-base-content/70 mb-3">Linki is the only place you work in. These services do their part behind it.</p>
      <ul className="bg-base-200 border border-base-300 rounded-xl">
        <Service name="Email finder (OpenEnrich)" state={!finder.configured ? "Not connected" : finder.reachable ? "Working" : "No answer"} tone={!finder.configured ? "off" : finder.reachable ? "on" : "ask"}>
          Looks for work addresses on the companies&apos; own websites. Start it from a list with Find emails. The results come back to that list.
        </Service>
        <Service name="Linki extension" state={!reading ? "Off on this server" : extension === undefined ? "Checking" : extension === null ? "Not in this browser" : extension.current ? `Version ${extension.version}` : `Version ${extension.version}, update needed`} tone={!reading || extension === undefined ? "off" : extension?.current ? "on" : "ask"}>
          Reads a Sales Navigator list or your account numbers in your own browser, when you ask. LinkedIn has not authorised it. <Link className="link link-primary" href="/setup#linkedin-rules">What that means</Link>.
        </Service>
        <Service name="Official LinkedIn sign-in" state={official === null ? "Unknown" : !official.configured ? "Not set up" : official.receipts.length ? "Recorded" : "Ready"} tone={official?.receipts.length ? "on" : "off"}>
          Optional. LinkedIn confirms who you are. It gives no access to lists, connections or Sales Navigator, so Linki works without it.
        </Service>
        {pilot && <Service name="Apollo" state="Off in this pilot" tone="off">The connection and any saved key are kept as they are. Nothing is sent to Apollo.</Service>}
        <Service name="n8n" state="Not needed" tone="off">No step in Linki depends on it. It can be added later for scheduled work or to pass results to another system.</Service>
      </ul>
      {finder.configured && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer font-medium py-2">Tools for administrators</summary>
          <p className="text-base-content/70 mb-2">For checks and support. They open in a new tab.</p>
          <ul className="list-disc pl-5 space-y-1 text-base-content/70">
            <li><a className="link link-primary" href="/leadops/" target="_blank" rel="noopener noreferrer">Lead processing</a>: imports a file into the database that the email finder uses. It does not change the lists in Linki.</li>
            <li><a className="link link-primary" href="/" target="_blank" rel="noopener noreferrer">OpenEnrich</a>: the email finder&apos;s own screen, with its own tables.</li>
          </ul>
        </details>
      )}
    </section>
  );
}
