import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { RiUploadLine } from "react-icons/ri";
import Busy from "@/components/ui/Busy";
import { linkiFetch } from "@/lib/app-path";
import type { ExportFormat, ExportKind, Selection } from "@/lib/contact-export";

export interface ExportScope {
  key: string;
  label: string;
  selection: Selection;
  /** Everything across lists: the person may want the test contacts too. */
  offersTest?: boolean;
}
export interface ExportList { id: string; name: string; count: number }

const plural = (n: number, kind: ExportKind) => `${n.toLocaleString("en-GB")} ${kind === "contacts" ? (n === 1 ? "contact" : "contacts") : n === 1 ? "company" : "companies"}`;

/** The one Export button of Linki. It says how many records a file will hold before anything is downloaded. */
export default function ExportButton({ kind, scopes, lists }: { kind: ExportKind; scopes: ExportScope[]; lists?: ExportList[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" data-tour="export" className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium border border-base-300 hover:bg-base-300/50 transition-colors" onClick={() => setOpen(true)}>
        <RiUploadLine size={15} /> Export
      </button>
      {open && <ExportDialog kind={kind} scopes={scopes} lists={lists} onClose={() => setOpen(false)} />}
    </>
  );
}

function ExportDialog({ kind, scopes, lists, onClose }: { kind: ExportKind; scopes: ExportScope[]; lists?: ExportList[]; onClose: () => void }) {
  const title = useId();
  const [key, setKey] = useState(scopes[0]?.key ?? "lists");
  const [chosen, setChosen] = useState<string[]>(() => (lists ?? []).map(l => l.id));
  const [includeTest, setIncludeTest] = useState(false);
  const [format, setFormat] = useState<ExportFormat>("xlsx");
  // What the server counted, and for which request, so that an older answer is never shown for a newer choice.
  const [counted, setCounted] = useState<{ asked: string; records: number; limit: number } | null>(null);
  const [busy, setBusy] = useState(false);

  const scope = scopes.find(s => s.key === key);
  const selection: Selection = scope ? scope.selection : { scope: "lists", lists: chosen };
  const request = JSON.stringify({ kind, selection, includeTest: !!scope?.offersTest && includeTest });
  const records = counted?.asked === request ? counted.records : null;
  const tooMany = records !== null && records > (counted?.limit ?? 0);

  useEffect(() => {
    let current = true;
    linkiFetch("/api/export", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...JSON.parse(request), format: "count" }) })
      .then(async res => { if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error); return res.json(); })
      .then(data => { if (current) setCounted({ asked: request, ...data }); })
      .catch(error => { if (current) toast.error(error.message || "Linki could not count the records"); });
    return () => { current = false; };
  }, [request]);

  useEffect(() => {
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [onClose]);

  async function download() {
    setBusy(true);
    try {
      const res = await linkiFetch("/api/export", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...JSON.parse(request), format }) });
      if (!res.ok) { toast.error((await res.json().catch(() => ({}))).error ?? "The export failed"); return; }
      const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? `linki-${kind}.${format}`;
      const address = URL.createObjectURL(await res.blob()), link = document.createElement("a");
      link.href = address; link.download = name; document.body.append(link); link.click(); link.remove();
      // The browser reads the file after the click, so its address is kept for a moment.
      setTimeout(() => URL.revokeObjectURL(address), 60_000);
      toast.success(`${name} downloaded`);
      onClose();
    } finally { setBusy(false); }
  }

  return (
    <div className="modal modal-open" role="dialog" aria-modal="true" aria-labelledby={title}>
      <div className="modal-box bg-base-200 border border-base-300/50 max-w-md text-left">
        <h3 id={title} className="font-semibold text-base mb-4">Export {kind}</h3>
        <fieldset className="space-y-2 mb-4">
          <legend className="text-xs text-base-content/70 mb-1">What to export</legend>
          {scopes.map(s => (
            <label key={s.key} className="flex items-center gap-2 text-sm cursor-pointer">
              <input type="radio" name="export-scope" className="radio radio-sm radio-primary" checked={key === s.key} onChange={() => setKey(s.key)} /> {s.label}
            </label>
          ))}
          {lists && lists.length > 0 && (
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input type="radio" name="export-scope" className="radio radio-sm radio-primary" checked={key === "lists"} onChange={() => setKey("lists")} /> Chosen lists
            </label>
          )}
          {key === "lists" && lists && (
            <ul className="ml-6 max-h-48 overflow-y-auto border border-base-300/50 rounded-lg p-2 space-y-1">
              {lists.map(l => (
                <li key={l.id}>
                  <label className="flex items-center gap-2 text-sm cursor-pointer">
                    <input type="checkbox" className="checkbox checkbox-xs" checked={chosen.includes(l.id)} onChange={() => setChosen(c => c.includes(l.id) ? c.filter(id => id !== l.id) : [...c, l.id])} />
                    <span className="flex-1 min-w-0 truncate">{l.name}</span>
                    <span className="text-xs text-base-content/70 tabular-nums">{l.count}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </fieldset>
        {scope?.offersTest && kind === "contacts" && (
          <label className="flex items-center gap-2 text-sm mb-4 cursor-pointer">
            <input type="checkbox" className="checkbox checkbox-sm" checked={includeTest} onChange={e => setIncludeTest(e.target.checked)} /> Include test contacts
          </label>
        )}
        <fieldset className="flex flex-wrap gap-4 mb-4">
          <legend className="text-xs text-base-content/70 mb-1">File</legend>
          {([["xlsx", "Excel (.xlsx)"], ["csv", "CSV (.csv)"]] as const).map(([value, name]) => (
            <label key={value} className="flex items-center gap-2 text-sm cursor-pointer">
              <input type="radio" name="export-format" className="radio radio-sm radio-primary" checked={format === value} onChange={() => setFormat(value)} /> {name}
            </label>
          ))}
        </fieldset>
        <p role="status" data-export-count={records ?? undefined} className="text-sm">
          {records === null ? <><span className="loading loading-spinner loading-xs" /> Counting…</>
            : tooMany ? `${plural(records, kind)}. One file holds up to ${counted!.limit.toLocaleString("en-GB")}: choose lists or filters and export in parts.`
              : <><strong>{plural(records, kind)}</strong> will be in the file.</>}
        </p>
        {kind === "contacts" && key === "lists" && <p className="text-xs text-base-content/70 mt-1">Somebody on two of the lists is in the file once.</p>}
        <div className="modal-action mt-4">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary btn-sm" onClick={download} disabled={busy || !records || tooMany}>
            <Busy when={busy}>Download</Busy>
          </button>
        </div>
      </div>
      <div className="modal-backdrop" onClick={onClose} />
    </div>
  );
}
