import { useEffect, useState } from "react";
import { linkiFetch } from "@/lib/app-path";

interface Choice { id: string; name: string; profile: string; attempts: number }

/** For a list imported before Linki kept its LinkedIn account: shows what linking would do, and does it only when asked. */
export default function LinkAccount({ listId, onLinked }: { listId: string; onLinked: () => Promise<unknown> }) {
  const [accounts, setAccounts] = useState<Choice[]>([]);
  const [chosen, setChosen] = useState("");
  const [problem, setProblem] = useState("");
  useEffect(() => {
    let here = true;
    linkiFetch(`/api/lists/${listId}/account`, { cache: "no-store" }).then(r => r.ok ? r.json() : null).then(d => { if (here && d?.open) setAccounts(d.accounts); }).catch(() => {});
    return () => { here = false; };
  }, [listId]);
  if (!accounts.length) return null;
  const account = accounts.find(a => a.id === chosen);
  async function link() {
    const res = await linkiFetch(`/api/lists/${listId}/account`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ account_id: chosen, confirmed: true }) });
    if (!res.ok) return setProblem((await res.json().catch(() => ({}))).error ?? "The list could not be linked.");
    setAccounts([]);
    await onLinked();
  }
  return (
    <section aria-label="LinkedIn account of this list" className="mb-4 px-4 py-3 rounded-lg border border-base-300 bg-base-200 text-sm space-y-2">
      <p>This list was imported before Linki recorded which LinkedIn account it belongs to.</p>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2">Account
          <select aria-label="LinkedIn account" className="select select-bordered select-sm" value={chosen} onChange={e => { setChosen(e.target.value); setProblem(""); }}>
            <option value="">Choose…</option>
            {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        {account && <button type="button" className="btn btn-primary btn-sm" onClick={() => void link()}>Link this list</button>}
      </div>
      {account && <p className="text-base-content/70">The list will belong to linkedin.com/in/{account.profile}. Nobody in it changes, and nothing is read from LinkedIn. {account.attempts ? "An earlier import of this list was started for this account." : "No earlier import names this account."}</p>}
      {problem && <p role="alert">{problem}</p>}
    </section>
  );
}
