import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { RiMailLine, RiPuzzle2Line, RiSearchLine } from "react-icons/ri";
import Busy from "@/components/ui/Busy";
import { linkiFetch } from "@/lib/app-path";
import { useGuides, watchTime } from "@/lib/use-guides";
import { useLinkiExtension } from "@/lib/use-browser-import";
import type { SavedKey } from "@/pages/api/integrations";
import type { SetupState } from "@/pages/api/setup";

type Tone = "ok" | "ask" | "bad" | "off";
/** Every state has its own shape as well as its own colour. */
const DOT: Record<Tone, string> = {
  ok: "rounded-full bg-success", off: "rounded-full border-[1.5px] border-(--control-border)", bad: "rotate-45 rounded-[2px] bg-error",
  ask: "rounded-full border-[1.5px] border-warning bg-linear-to-r from-warning from-50% to-transparent to-50%",
};
const WORDS: Record<Tone, string> = { ok: "text-success", ask: "text-warning", bad: "text-error", off: "text-base-content/70" };
const BUTTON = "min-h-9 px-4 rounded-lg border text-sm font-medium whitespace-nowrap transition-colors disabled:opacity-60";
const PLAIN = `${BUTTON} border-(--control-border) bg-base-200 hover:border-base-content`, MAIN = `${BUTTON} border-primary bg-primary text-primary-content hover:bg-primary/90`;
const QUIET = `${BUTTON} border-transparent text-base-content/70 hover:text-base-content hover:bg-base-300/50`;
const day = (at: string) => new Date(at.includes("T") ? at : at.replace(" ", "T") + "Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

interface ServiceProps { id: string; name: string; what: string; mark: ReactNode; colour: string; tone: Tone; state: string; button?: string; main?: boolean; busy?: boolean; open?: boolean; onButton?: () => void; children?: ReactNode }
function Service({ id, name, what, mark, colour, tone, state, button, main, busy = false, open = false, onButton, children }: ServiceProps) {
  return (
    <li className="px-4 py-4 border-b border-base-300 last:border-b-0" data-service={id}>
      <div className="grid grid-cols-[2.5rem_minmax(0,1fr)] sm:grid-cols-[2.5rem_minmax(0,1fr)_auto] gap-x-3.5 gap-y-3 items-center">
        <span aria-hidden className="size-10 rounded-[10px] grid place-items-center font-semibold text-sm" style={{ color: colour, background: `color-mix(in srgb, ${colour} 12%, #fff)` }}>{mark}</span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
            <h3 className="font-medium text-[15px]">{name}</h3>
            <span role="status" className={`inline-flex items-center gap-1.5 text-[13px] ${WORDS[tone]}`}><span aria-hidden className={`size-2 shrink-0 ${DOT[tone]}`} />{state}</span>
          </div>
          <p className="text-sm text-base-content/70">{what}</p>
        </div>
        {button && (
          <button type="button" className={`${main ? MAIN : PLAIN} max-sm:col-start-2 justify-self-start`} disabled={busy} onClick={onButton}
            aria-label={`${button}: ${name}`} aria-expanded={children === undefined ? undefined : open} aria-controls={children === undefined ? undefined : `about-${id}`}>
            <Busy when={busy}>{button}</Busy>
          </button>
        )}
      </div>
      {open && children && <div id={`about-${id}`} className="sm:ml-13.5 mt-4 pt-4 border-t border-base-300 text-sm">{children}</div>}
    </li>
  );
}
function Group({ title, children }: { title: string; children: ReactNode }) {
  return <section className="mb-7"><h2 className="font-semibold text-[15px] mb-2">{title}</h2><ul className="bg-base-200 border border-base-300 rounded-xl">{children}</ul></section>;
}
function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return <dl className="grid sm:grid-cols-[max-content_1fr] gap-x-5 gap-y-1 mb-4">{rows.map(([name, value]) => <div key={name} className="contents"><dt className="text-base-content/70">{name}</dt><dd className="max-sm:mb-1.5">{value}</dd></div>)}</dl>;
}

const APOLLO_STEPS = ["In Apollo, open Settings, then Integrations, then API keys.", "Create a key and allow it to read lists, search contacts and match people.", "Paste it here. Linki asks Apollo at once whether the key works."];

/** The key of one service: type it, let the service confirm it, look at it, replace it or take it away. */
function KeyPanel({ service, name, saved, steps, onChange, onClose }: { service: string; name: string; saved: SavedKey | undefined; steps?: string[]; onChange: () => Promise<void>; onClose: () => void }) {
  const [typing, setTyping] = useState(!saved?.configured);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState<"save" | "check" | "remove" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  async function send(what: "save" | "check" | "remove", path: `/api/${string}`, init: RequestInit) {
    setBusy(what); setProblem(null);
    const res = await linkiFetch(path, { headers: { "Content-Type": "application/json" }, ...init });
    const answer = await res.json().catch(() => ({}));
    if (!res.ok) setProblem(answer.error ?? "That did not work. Try again.");
    await onChange();
    setBusy(null);
    return res.ok;
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (await send("save", "/api/integrations", { method: "POST", body: JSON.stringify({ key: service, api_key: key }) })) { setKey(""); setTyping(false); }
  }
  const message = <p role="status" className={problem ? "mt-2.5 text-error" : "sr-only"}>{problem ?? (busy === "save" ? `Asking ${name}` : "")}</p>;
  if (typing) return (
    <form onSubmit={save}>
      {steps && !saved?.configured && <ol className="list-decimal pl-5 space-y-1.5 mb-4 text-base-content/70">{steps.map(step => <li key={step}>{step}</li>)}</ol>}
      <label htmlFor={`key-${service}`} className="block font-medium mb-1">{name} API key</label>
      <div className="flex flex-wrap gap-2">
        <input id={`key-${service}`} type="password" autoComplete="off" autoFocus required value={key} onChange={event => setKey(event.target.value)}
          className="flex-[1_1_16rem] min-h-9 px-3 rounded-lg border border-(--control-border) bg-base-200 font-mono text-[13px]" />
        <button className={MAIN} disabled={busy !== null}><Busy when={busy === "save"}>{service === "apollo" ? "Check and connect" : "Save"}</Busy></button>
        <button type="button" className={QUIET} onClick={() => saved?.configured ? setTyping(false) : onClose()}>Cancel</button>
      </div>
      {message}
    </form>
  );
  return (
    <>
      <Facts rows={[["Key", saved?.api_key_masked ? `ends in ${saved.api_key_masked.replace(/•/g, "") || "hidden"}` : "saved"],
        ...(service === "apollo" ? [["Last checked", saved?.checked_at ? `${day(saved.checked_at)}, by asking Apollo` : "never. It was saved before Linki checked keys"], ["Used for", "Import from an Apollo list, Enrich on a list, and a campaign email to someone without an address"]] as [string, string][] : [])]} />
      <div className="flex flex-wrap gap-2">
        {service === "apollo" && <button type="button" className={PLAIN} disabled={busy !== null} onClick={() => send("check", "/api/integrations", { method: "PATCH", body: JSON.stringify({ key: service }) })}><Busy when={busy === "check"}>Check again</Busy></button>}
        <button type="button" className={PLAIN} disabled={busy !== null} onClick={() => { setProblem(null); setTyping(true); }}>Replace the key</button>
        <button type="button" className={`${BUTTON} border-transparent text-error hover:bg-error/10`} disabled={busy !== null}
          onClick={async () => { if (await send("remove", `/api/integrations?key=${service}`, { method: "DELETE" })) onClose(); }}><Busy when={busy === "remove"}>Disconnect</Busy></button>
      </div>
      {message}
    </>
  );
}

/** Every service behind Linki: what it does, whether it works now, and its own button. */
export default function Integrations({ hasPremium, onOpenEmail }: { hasPremium: boolean; onOpenEmail: () => void }) {
  const [setup, setSetup] = useState<SetupState | null>(null);
  const [keys, setKeys] = useState<SavedKey[]>([]);
  const [official, setOfficial] = useState<{ configured: boolean; receipts: unknown[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState(false);
  const { extension } = useLinkiExtension();
  const film = useGuides().find(f => f.id === "01-Getting-Started-and-Email");
  const loadSetup = useCallback(async () => { const res = await linkiFetch("/api/setup", { cache: "no-store" }); if (!res.ok) throw new Error(); setSetup(await res.json()); }, []);
  const loadKeys = useCallback(async () => { const res = await linkiFetch("/api/integrations", { cache: "no-store" }); if (res.ok) setKeys(await res.json()); }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- both set their state after the answer
    loadSetup().catch(() => setFailed(true)); void loadKeys().catch(() => {});
    linkiFetch("/api/linkedin/connect", { cache: "no-store" }).then(async res => { if (res.ok) setOfficial(await res.json()); }).catch(() => {});
  }, [loadSetup, loadKeys]);
  if (failed) return <p role="alert" className="text-sm">The services could not be checked. Reload the page to try again.</p>;
  if (!setup) return <p className="text-sm text-base-content/70"><span className="loading loading-spinner loading-xs" /> Checking the services…</p>;

  const { finder, reading, server, pilot, mailboxes, sending, providers, accounts } = setup;
  const toggle = (id: string) => setOpen(now => now === id ? null : id);
  const finderWorks = finder.configured && finder.service === "up" && finder.database;
  const readAt = accounts.map(a => a.li_stats_synced_at).filter((at): at is string => !!at).sort().at(-1);
  const apollo = keys.find(k => k.key === "apollo");
  const apolloTone: Tone = !providers ? "off" : !apollo?.configured ? "off" : apollo.problem ? "bad" : apollo.checked_at ? "ok" : "ask";
  const apolloState = !providers ? (pilot ? "Off in this pilot" : "Off on this server") : !apollo?.configured ? "Not connected" : apollo.problem ? "Key refused" : apollo.checked_at ? `Connected, checked ${day(apollo.checked_at)}` : "Key saved, not checked";
  const writer = (id: string, name: string, mark: string, colour: string, what: string) => {
    const saved = keys.find(k => k.key === id);
    return hasPremium
      ? <Service id={id} name={name} mark={mark} colour={colour} what={what} tone={saved?.configured ? "ok" : "off"} state={saved?.configured ? "Key saved" : "Not connected"} button={saved?.configured ? "Configure" : "Connect"} main={!saved?.configured} open={open === id} onButton={() => toggle(id)}>
          <KeyPanel key={String(saved?.configured)} service={id} name={name} saved={saved} onChange={loadKeys} onClose={() => setOpen(null)} />
        </Service>
      : <Service id={id} name={name} mark={mark} colour={colour} what={`${what} The AI writer is not part of this edition of Linki.`} tone="off" state="Not in this edition" />;
  };
  return (
    <div>
      <Group title="Find people and their addresses">
        <Service id="finder" name="Email finder" colour="#1d4ed8" mark={<RiSearchLine size={20} />} what="Looks for work addresses on the companies' own websites. Part of Linki, with no key and no cost."
          tone={!finder.configured ? "off" : finderWorks ? "ok" : finder.service === "down" ? "bad" : "ask"}
          state={!finder.configured ? "Not set up on this server" : finderWorks ? `Working${checked ? ", checked just now" : ""}` : finder.service === "down" ? "No answer" : finder.service === "up" ? "Works, but its results are out of reach" : "Could not be checked"}
          button={finder.configured ? "Check now" : undefined} busy={checking}
          onButton={async () => { setChecking(true); await loadSetup().then(() => setChecked(true), () => setFailed(true)); setChecking(false); }} />
        <Service id="extension" name="Linki extension" colour="#0369a1" mark={<RiPuzzle2Line size={20} />} what="Reads a Sales Navigator list in your own browser, when you ask."
          tone={!reading || extension === undefined ? "off" : extension === null ? "off" : extension.current && extension.on !== false ? "ok" : "ask"}
          state={!reading ? "Off on this server" : extension === undefined ? "Looking for it" : extension === null ? "Not in this browser" : !extension.current ? `Version ${extension.version}, update needed` : extension.on === false ? `Version ${extension.version}, not turned on yet` : `Version ${extension.version} in this browser`}
          button={reading ? (extension?.current ? "Configure" : "Connect") : undefined} main={reading && extension === null} open={open === "extension"} onButton={() => toggle("extension")}>
          <Facts rows={[["LinkedIn figures", readAt ? `Last read on ${day(readAt)}` : "Not read yet"], ["Reads", "Lists of leads, and your own account figures"], ["LinkedIn's view", <Link key="rules" className="link link-primary" href="/setup#linkedin-rules">It has not authorised this. What that means</Link>]]} />
          <Link className={`${PLAIN} inline-flex items-center`} href="/setup">Open Setup</Link>
        </Service>
        <Service id="apollo" name="Apollo.io" colour="#4f46e5" mark="Ap" what="Adds job details, company facts and email addresses to a list. Paid by your own Apollo plan."
          tone={apolloTone} state={apolloState} button={providers ? (apollo?.configured ? "Configure" : "Connect") : undefined} main={!apollo?.configured} open={open === "apollo"} onButton={() => toggle("apollo")}>
          <KeyPanel key={String(apollo?.configured)} service="apollo" name="Apollo" saved={apollo} steps={APOLLO_STEPS} onChange={loadKeys} onClose={() => setOpen(null)} />
        </Service>
      </Group>
      {!pilot && <Group title="Send and receive">
        <Service id="mailbox" name="Mailbox" colour="#166534" mark={<RiMailLine size={20} />} what="Sends your campaigns from your own address and brings the replies back. Gmail, Outlook or your company's server."
          tone={!sending ? "off" : mailboxes.tested ? "ok" : mailboxes.saved ? "ask" : "off"}
          state={!sending ? "Off on this server" : mailboxes.tested ? `${mailboxes.tested} ${mailboxes.tested === 1 ? "mailbox" : "mailboxes"} ready` : mailboxes.saved ? "Saved, not tested yet" : "No mailbox yet"}
          button={mailboxes.saved ? "Configure" : "Connect"} main={!mailboxes.saved && sending} open={open === "mailbox"} onButton={() => toggle("mailbox")}>
          <p className="text-base-content/70 mb-3">You add mailboxes in the Email tab, where Linki tests sending and receiving separately.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={MAIN} onClick={onOpenEmail}>Open the Email tab</button>
            {film && <Link className={`${QUIET} inline-flex items-center`} href={`/guides?film=${film.id}`}>Watch how, {watchTime(film.seconds)}</Link>}
          </div>
        </Service>
      </Group>}
      {!pilot && <Group title="Write with AI">
        {writer("openrouter", "OpenRouter", "OR", "#0369a1", "Would write each message with a model you choose.")}
        {writer("claude", "Claude", "AI", "#92400e", "Would write each message with Claude.")}
      </Group>}
      <details className="text-sm">
        <summary className="cursor-pointer font-medium py-1.5">Server details for your administrator</summary>
        <div className="mt-2">
          <Facts rows={[
            ["Results database", !finder.configured ? "Not set up" : finder.database ? "Connected" : "Not reachable"],
            ["Last email search", finder.last ? day(finder.last.at) : "None yet"],
            ...(pilot ? [] : [["Automatic LinkedIn actions", server ? "On. LinkedIn does not permit them and can close the account" : "Off. LinkedIn does not permit them and can close the account"]] as [string, string][]),
            ["LinkedIn sign-in", official === null ? "Unknown" : !official.configured ? "Not set up" : "Works. It confirms who you are and gives no access to lists"],
            ...(finder.configured ? [["Own screens", <span key="tools"><a className="link link-primary" href="/leadops/" target="_blank" rel="noopener noreferrer">Lead processing</a> and <a className="link link-primary" href="/" target="_blank" rel="noopener noreferrer">OpenEnrich</a>, in a new tab</span>]] as [string, ReactNode][] : []),
          ]} />
        </div>
      </details>
    </div>
  );
}
