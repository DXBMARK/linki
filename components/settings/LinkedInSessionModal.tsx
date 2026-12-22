import { useRef, useState } from "react";
import { toast } from "sonner";
import { linkiFetch } from "@/lib/app-path";
import { waitForLoginJob } from "@/lib/login-client";

type Stage = "creds" | "code" | "approve";
const input = "input input-bordered input-sm w-full bg-base-300/50";
const label = "label text-xs text-base-content/50 pb-1";

export function LinkedInSessionModal({ account, onClose, onConnected }: {
  account: { id: string; email: string }; onClose: () => void; onConnected: () => void;
}) {
  const [mode, setMode] = useState<"login" | "session">("login");
  const [stage, setStage] = useState<Stage>("creds");
  const [secret, setSecret] = useState("");
  const [extra, setExtra] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  function close() { if (!inFlight.current) onClose(); }
  function switchMode(next: "login" | "session") {
    setMode(next); setStage("creds"); setSecret(""); setExtra(""); setMessage("");
  }
  function connected() {
    toast.success("LinkedIn session connected");
    onConnected();
  }

  async function login() {
    const body = stage === "creds" ? { step: "start", email: account.email, password: secret }
      : stage === "code" ? { step: "verify", code: secret } : { step: "await" };
    const route = `/api/accounts/${account.id}/login` as const;
    const result = await waitForLoginJob(
      () => linkiFetch(route, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body), signal: AbortSignal.timeout(12_000),
      }),
      id => linkiFetch(`${route}?job=${encodeURIComponent(id)}`, { cache: "no-store", signal: AbortSignal.timeout(12_000) }),
    );
    if (result.status === "authenticated") return connected();
    setMessage(result.message);
    if (result.status === "challenge" && result.kind === "app") setStage("approve");
    else if (result.status === "challenge" && result.kind === "otp") setStage("code");
    else setStage("creds");
  }

  async function saveSession() {
    const res = await linkiFetch(`/api/accounts/${account.id}/authenticate`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ li_at: secret, document_cookie: extra }), signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "Session could not be saved");
    connected();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true); setMessage("");
    try {
      await (mode === "login" ? login() : saveSession());
    } catch (error) {
      setStage("creds");
      setMessage(error instanceof Error && !["AbortError", "TimeoutError"].includes(error.name)
        ? error.message : "The request did not complete. It was not retried.");
    } finally {
      setSecret(""); setExtra("");
      inFlight.current = false;
      setBusy(false);
    }
  }

  const action = mode === "session" ? "Save session" : stage === "creds" ? "Log in" : stage === "code" ? "Verify code" : "I approved it, continue";
  return (
    <div className="modal modal-open">
      <div className="modal-box bg-base-200 border border-base-300/50 max-w-lg" role="dialog" aria-modal="true" aria-labelledby="li-session-title">
        <h3 id="li-session-title" className="font-semibold text-base mb-1">Connect LinkedIn session</h3>
        <p className="text-xs text-base-content/60 mb-3">Sales Navigator import, stats sync and campaigns run as {account.email}. LinkedIn does not permit automation and can restrict or close the account.</p>
        <div className="flex gap-2 mb-3">
          {(["login", "session"] as const).map(m => (
            <button key={m} type="button" aria-pressed={mode === m} disabled={busy} onClick={() => switchMode(m)} className={`btn btn-xs ${mode === m ? "btn-primary" : ""}`}>
              {m === "login" ? "Password" : "Existing session"}
            </button>
          ))}
        </div>
        <form onSubmit={submit} className="flex flex-col gap-3">
          {message && <div role="alert" className={`text-xs rounded-lg p-3 ${stage === "creds" ? "bg-error/10 text-error" : "bg-info/10 text-info"}`}>{message}</div>}
          {mode === "login" && stage === "creds" && (
            <div>
              <label htmlFor="li-password" className={label}>LinkedIn password for {account.email}</label>
              <input id="li-password" type="password" autoComplete="off" className={input} value={secret} onChange={e => setSecret(e.target.value)} required />
            </div>
          )}
          {mode === "login" && stage === "code" && (
            <div>
              <label htmlFor="li-code" className={label}>Verification code</label>
              <input id="li-code" inputMode="numeric" autoComplete="one-time-code" className={input} value={secret} onChange={e => setSecret(e.target.value)} required />
            </div>
          )}
          {mode === "session" && (
            <>
              <p className="text-xs text-base-content/60">In the browser where this account is signed in, open DevTools, Application, Cookies, https://www.linkedin.com and copy the li_at value.</p>
              <div>
                <label htmlFor="li-at" className={label}>li_at value</label>
                <input id="li-at" type="password" autoComplete="off" className={input} value={secret} onChange={e => setSecret(e.target.value)} required />
              </div>
              <div>
                <label htmlFor="li-extra" className={label}>document.cookie output (optional)</label>
                <textarea id="li-extra" className="textarea textarea-bordered w-full bg-base-300/50 text-xs h-20" value={extra} onChange={e => setExtra(e.target.value)} />
              </div>
            </>
          )}
          <div className="modal-action mt-1">
            <button type="button" className="btn btn-sm" onClick={close} disabled={busy}>Cancel</button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>{busy ? "Working…" : action}</button>
          </div>
        </form>
      </div>
      <div className="modal-backdrop" onClick={close} />
    </div>
  );
}
