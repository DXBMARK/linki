import Head from "next/head";
import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { RiCheckboxCircleFill, RiErrorWarningFill, RiIndeterminateCircleLine } from "react-icons/ri";
import { linkiFetch } from "@/lib/app-path";
import { identifyInBrowser, useLinkiExtension, type ReadProgress } from "@/lib/use-browser-import";
import type { SetupState } from "@/pages/api/setup";

type Tone = "ready" | "action" | "off";
const ICON: Record<Tone, ReactNode> = {
  ready: <RiCheckboxCircleFill size={18} className="text-success" aria-label="Ready" />,
  action: <RiErrorWarningFill size={18} className="text-warning" aria-label="Needs your attention" />,
  off: <RiIndeterminateCircleLine size={18} className="text-base-content/70" aria-label="Not used" />,
};
const FINDER_ANSWER = { up: "answers", down: "does not answer", unknown: "unknown" };
const when = (utc: string) => new Date(utc.replace(" ", "T") + "Z").toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

function Item({ tone, title, children }: { tone: Tone; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-3 p-4 border-b border-base-300 last:border-b-0">
      <span className="mt-0.5 shrink-0">{ICON[tone]}</span>
      <div className="min-w-0 flex-1 text-sm space-y-2">
        <h2 className="font-medium">{title}</h2>
        <div className="text-base-content/70 space-y-2">{children}</div>
      </div>
    </li>
  );
}

export default function Setup() {
  const [state, setState] = useState<SetupState | null>(null);
  const [official, setOfficial] = useState<{ configured: boolean; receipts: Array<{ account_id: string }> } | null>(null);
  const [failed, setFailed] = useState(false);
  const { extension, ask } = useLinkiExtension();
  const [looking, setLooking] = useState<{ accountId: string; step: ReadProgress["step"] | null } | null>(null);
  const [seen, setSeen] = useState<{ accountId: string; profile: string } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await linkiFetch("/api/setup", { cache: "no-store" });
    if (!res.ok) throw new Error();
    setState(await res.json());
    setFailed(false);
  }, []);
  useEffect(() => {
    // Loading what the server knows.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load().catch(() => setFailed(true));
    linkiFetch("/api/linkedin/connect", { cache: "no-store" }).then(async res => { if (res.ok) setOfficial(await res.json()); }).catch(() => {});
  }, [load]);

  // Whoever turns the extension on in another tab comes back to a page that knows it.
  useEffect(() => {
    if ((extension !== null && extension?.on !== false) || !state?.reading) return;
    const back = () => { if (document.visibilityState === "visible") ask(); };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [extension, state?.reading, ask]);

  async function look(accountId: string) {
    setProblem(null); setSeen(null); setLooking({ accountId, step: null });
    try {
      setSeen({ accountId, profile: await identifyInBrowser(({ step }) => setLooking({ accountId, step })) });
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "The LinkedIn profile could not be read.");
    } finally {
      setLooking(null);
    }
  }
  async function confirm() {
    if (!seen) return;
    const res = await linkiFetch(`/api/accounts/${seen.accountId}/browser-profile`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ profile: seen.profile, confirmed: true }),
    });
    if (!res.ok) return setProblem((await res.json().catch(() => ({}))).error ?? "The profile could not be saved.");
    setSeen(null);
    await load();
  }

  if (failed) return <div role="alert" className="text-sm">Setup could not be loaded. <button className="link link-primary" onClick={() => load().catch(() => {})}>Try again</button></div>;
  if (!state) return <p className="text-sm text-base-content/70"><span className="loading loading-spinner loading-xs" /> Loading…</p>;
  const canRead = state.reading && extension?.current === true;

  return (
    <>
      <Head><title>Setup — Linki</title><meta name="robots" content="noindex, nofollow" /></Head>
      <div className="max-w-3xl">
        <h1 className="text-xl font-semibold">Setup</h1>
        <p className="text-sm text-base-content/70 mt-1 mb-5">What is ready, and what to do when something is not. Linki never asks for your LinkedIn password here.</p>
        <ul className="bg-base-200 border border-base-300 rounded-xl">
          <Item tone={state.operator ? "ready" : "action"} title="Signed in to Linki">
            {state.operator ? <p>You are signed in as {state.operator.email}.</p> : <p>This is a service connection, not a person. Sign in to use Linki.</p>}
          </Item>

          <Item tone={!state.reading ? "off" : extension?.current && extension.on !== false ? "ready" : "action"} title="Linki extension in this browser">
            {!state.reading ? <p>Reading LinkedIn is turned off on this server.</p>
              : extension === undefined ? <p>Looking for the extension…</p>
              : extension === null ? <>
                <p>The extension is not running in this browser. It reads lists and account numbers from your own LinkedIn tab, only when you ask.</p>
                <ol className="list-decimal pl-5 space-y-1">
                  <li>Open the Extensions page of Chrome from the menu: Extensions, then Manage Extensions.</li>
                  <li>If Linki is listed, turn it on. If it is not, turn on Developer mode, choose Load unpacked and select the Linki extension folder from your Linki contact.</li>
                  <li>Come back to this tab. Linki looks again by itself.</li>
                </ol>
                <button type="button" className="btn btn-sm" onClick={ask}>Look again</button>
              </>
              : !extension.current ? <>
                <p>Version {extension.version} is too old for this version of Linki. Update the extension on the Extensions page of Chrome, then reload this page.</p>
                <button type="button" className="btn btn-sm" onClick={() => location.reload()}>Reload page</button>
              </>
              : extension.on === false ? <>
                <p>Version {extension.version} is installed but turned off. It reads nothing until you agree to it.</p>
                <p>Choose the Linki icon in Chrome&apos;s toolbar, then Read and decide. Linki looks again when you come back to this tab.</p>
              </>
              : <p>Version {extension.version} is running.</p>}
          </Item>

          {state.accounts.length === 0 && (
            <Item tone="action" title="LinkedIn account"><p>No account yet. <Link className="link link-primary" href="/settings?tab=linkedin">Add one in Settings</Link>.</p></Item>
          )}
          {state.accounts.map(account => (
            <Item key={account.id} tone={account.li_profile ? "ready" : "action"} title={`LinkedIn profile of ${account.name}`}>
              {account.li_profile
                ? <p>Linked to <span className="font-medium text-base-content">linkedin.com/in/{account.li_profile}</span>. Anything read while another profile is signed in is refused.</p>
                : <p>Not confirmed yet. Linki needs to know which LinkedIn profile this is before it reads anything for it.</p>}
              {!account.li_profile && <button type="button" className="btn btn-primary btn-sm" disabled={!canRead || looking !== null} onClick={() => look(account.id)}>
                {looking?.accountId === account.id ? <><span className="loading loading-spinner loading-xs" /> {looking.step === "sign-in" ? "Sign in on the LinkedIn tab…" : "Looking…"}</> : "See who is signed in"}
              </button>}
              {seen?.accountId === account.id && (
                <div role="group" aria-label="Confirm the profile" className="border border-primary/40 bg-primary/5 rounded-lg p-3 space-y-2">
                  <p className="text-base-content">This browser is signed in to LinkedIn as <span className="font-medium">linkedin.com/in/{seen.profile}</span>. Is that {account.name}? This cannot be changed later.</p>
                  <div className="flex gap-2">
                    <button type="button" className="btn btn-primary btn-sm" onClick={confirm}>Yes, link this profile</button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSeen(null)}>No</button>
                  </div>
                </div>
              )}
              <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-1 text-xs">
                <div><dt className="inline">Official LinkedIn sign-in: </dt><dd className="inline text-base-content">{official === null ? "unknown" : !official.configured ? "not set up" : official.receipts.some(r => r.account_id === account.id) ? "recorded" : "not recorded"}</dd></div>
                <div><dt className="inline">Session on the server: </dt><dd className="inline text-base-content">{!state.server ? "not used" : account.server_session ? "stored" : "none"}</dd></div>
                <div><dt className="inline">Numbers last read: </dt><dd className="inline text-base-content">{account.li_stats_synced_at ? when(account.li_stats_synced_at) : "never"}</dd></div>
                <div><dt className="inline">Lists of this account: </dt><dd className="inline text-base-content tabular-nums">{account.lists}</dd></div>
              </dl>
            </Item>
          ))}
          {state.unbound.length > 0 && (
            <Item tone="off" title={state.unbound.length === 1 ? "A list without a LinkedIn account" : `${state.unbound.length} lists without a LinkedIn account`}>
              <p>They were imported before Linki recorded which account a list belongs to. They work as they are, and Linki does not link them by itself.</p>
              <details>
                <summary className="cursor-pointer w-fit text-primary py-1">What is known about each</summary>
                <ul className="mt-2 space-y-3">
                  {state.unbound.map(list => (
                    <li key={list.id} className="border-l-2 border-base-300 pl-3">
                      <p className="font-medium text-base-content"><Link className="link" href={`/lists/${list.id}`}>{list.name}</Link>, <span className="tabular-nums">{list.members}</span> {list.members === 1 ? "person" : "people"}</p>
                      <p>{list.last_read_at ? `Last read ${when(list.last_read_at)}${list.last_read_source === "browser" ? " in a browser" : ""}.` : "No completed read is recorded."} {list.has_link ? "Its LinkedIn link is saved." : "No LinkedIn link is saved."}</p>
                      <p>{list.proposed ? `Could belong to ${list.proposed.name}: ${list.reason.toLowerCase().replace(/\.$/, "")}. That account would then have ${list.proposed.lists_after} lists instead of ${list.proposed.lists_now}.` : `No account is suggested. ${list.reason}`} The people in it would not change.</p>
                      {list.conflicts.map(text => <p key={text} className="text-warning">{text}</p>)}
                    </li>
                  ))}
                </ul>
              </details>
            </Item>
          )}
          <Item tone={!state.finder.configured ? "off" : state.finder.database && state.finder.service === "up" && state.finder.approved !== 0 ? "ready" : "action"} title="Email finder">
            {!state.finder.configured ? <p>OpenEnrich is not connected on this server.</p>
              : <>
                {!state.finder.database || state.finder.service !== "up" ? <p>{state.finder.service === "down" ? "The email finder does not answer." : !state.finder.database ? "The results database does not answer." : "The email finder did not say whether it works."} Lists and imports still work. <button type="button" className="link link-primary" onClick={() => load().catch(() => setFailed(true))}>Check again</button></p>
                  : state.finder.approved === 0 ? <p>It works, but no contact is approved for a lookup yet. Ask your Linki contact.</p>
                  : <p>Open a list and choose Find emails.{state.finder.approved ? ` ${state.finder.approved} contacts are approved for a lookup.` : ""}</p>}
                <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-1 text-xs">
                  <div><dt className="inline">Finder service: </dt><dd className="inline text-base-content">{FINDER_ANSWER[state.finder.service]}</dd></div>
                  <div><dt className="inline">Results database: </dt><dd className="inline text-base-content">{state.finder.database ? "answers" : "does not answer"}</dd></div>
                  <div className="sm:col-span-2"><dt className="inline">Last completed lookup: </dt><dd className="inline text-base-content">{state.finder.last ? `${when(state.finder.last.at)}, ${state.finder.last.checked} checked` : "none yet"}</dd></div>
                </dl>
              </>}
          </Item>
          {!state.pilot && (
            <Item tone={!state.sending ? "off" : state.mailboxes.tested ? "ready" : state.mailboxes.saved ? "action" : "off"} title="Mailbox for sending">
              {!state.sending ? <p>Sending is turned off on this server. Campaigns can be drafted and previewed, but nothing leaves Linki.</p>
                : state.mailboxes.tested ? <p>{state.mailboxes.tested} {state.mailboxes.tested === 1 ? "mailbox is" : "mailboxes are"} ready. Nothing is sent until you start a campaign or press Send yourself.</p>
                : state.mailboxes.saved ? <p>A mailbox is saved but not tested yet. <Link className="link link-primary" href="/settings?tab=email">Test it in Settings</Link>.</p>
                : <p>Needed only to send email from Linki. <Link className="link link-primary" href="/settings?tab=email">Add one in Settings</Link>.</p>}
            </Item>
          )}
          {problem && <li role="alert" className="p-4 text-sm bg-error/10">{problem}</li>}
        </ul>
        <section id="linkedin-rules" aria-labelledby="linkedin-rules-title" className="mt-6 scroll-mt-20 text-sm max-w-prose space-y-2">
          <h2 id="linkedin-rules-title" className="font-medium text-base">LinkedIn&apos;s rules on reading lists</h2>
          <p>LinkedIn does not permit extensions or other software that copy data from its pages without its authorisation. It may restrict or close an account that uses them, even when no message is sent. LinkedIn has not authorised the Linki extension.</p>
          <p>Whether to use it is a decision for your organisation. Without it, Linki still works with a file: choose Import on a list, then a CSV file.</p>
          <ul className="list-disc pl-5 space-y-1">
            <li><a className="link link-primary" href="https://www.linkedin.com/help/linkedin/answer/a1341387" target="_blank" rel="noopener noreferrer">LinkedIn on prohibited software and extensions</a></li>
            <li><a className="link link-primary" href="https://www.linkedin.com/legal/user-agreement" target="_blank" rel="noopener noreferrer">LinkedIn User Agreement, section 8.2</a></li>
          </ul>
        </section>
        {state.pilot && <p className="text-sm text-base-content/70 mt-4">This is a pilot. Campaigns can be drafted and previewed, but nothing can be sent.</p>}
      </div>
    </>
  );
}
