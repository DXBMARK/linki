import { useEffect, useId, useState } from "react";
import { linkiFetch } from "@/lib/app-path";

export interface Choice { id: string; name: string; detail?: string | null }

/** Find one record by typing part of its name, and choose it. The newest search wins, however late an older one answers. */
export default function SearchPick({ label, placeholder, initial = "", address, choices, action, onPick, onCancel }: {
  label: string; placeholder: string; initial?: string; action: string;
  address: (words: string) => `/api/${string}`; choices: (answer: unknown) => Choice[]; onPick: (choice: Choice) => Promise<void>; onCancel: () => void;
}) {
  const id = useId();
  const [words, setWords] = useState(initial);
  const [found, setFound] = useState<Choice[] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const search = new AbortController();
    const wait = setTimeout(() => {
      linkiFetch(address(words.trim()), { signal: search.signal }).then(async res => { if (res.ok) setFound(choices(await res.json())); }).catch(() => {});
    }, 200);
    return () => { clearTimeout(wait); search.abort(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only what was typed asks again
  }, [words]);
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium mb-1">{label}</label>
      <div className="flex gap-2">
        <input id={id} autoFocus className="input input-bordered input-sm flex-1 bg-base-200" placeholder={placeholder} value={words} onChange={event => setWords(event.target.value)} onKeyDown={event => { if (event.key === "Escape") onCancel(); }} />
        <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>Cancel</button>
      </div>
      <p role="status" className="sr-only">{found ? `${found.length} found` : "Searching"}</p>
      {found && !found.length && <p className="text-sm text-base-content/70 mt-2">Nothing found{words.trim() ? ` for ${words.trim()}` : ""}.</p>}
      {!!found?.length && (
        <ul className="mt-2 max-h-56 overflow-y-auto border border-base-300 rounded-lg divide-y divide-base-300">
          {found.map(choice => (
            <li key={choice.id} className="flex items-center gap-3 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1"><span className="block truncate">{choice.name}</span>{choice.detail && <span className="block truncate text-xs text-base-content/70">{choice.detail}</span>}</span>
              <button type="button" className="btn btn-sm" disabled={busy} aria-label={`${action} ${choice.name}`} onClick={async () => { setBusy(true); await onPick(choice); setBusy(false); }}>{action}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
