import { counted, dayLabel } from "@/lib/day-label";
import { useServerMode } from "@/lib/use-linkedin-automation";
import { linkiFetch } from "@/lib/app-path";
import { waitForStatsSync } from "@/lib/stats-sync-client";
import { installedExtension, numbersInBrowser, useLinkiExtension } from "@/lib/use-browser-import";
import ListActions from "@/components/lists/ListActions";
import Head from "next/head";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { FiUserPlus, FiMessageSquare, FiEye, FiRepeat, FiUsers, FiRefreshCw } from "react-icons/fi";
import { RiAddLine, RiMailSendLine, RiReplyLine, RiRobot2Line, RiLinkedinBoxLine, RiFilterLine } from "react-icons/ri";

interface DashboardStats {
  totals: {
    total_targets: number;
    profiles_visited: number;
    connections_requested: number;
    connected: number;
    messages_sent: number;
    inmails_sent: number;
    replies_received: number;
    active_runs: number;
    total_lists: number;
    total_workflows: number;
    emails_sent: number;
    email_replies: number;
  };
  today: {
    visits_today: number;
    connections_today: number;
    messages_today: number;
    inmails_today: number;
    emails_today: number;
  };
  activity: { day: string; visits: number; connections: number; messages: number; inmails: number; emails: number }[];
  lists: { id: string; name: string }[];
  workflows: { id: string; name: string }[];
}

interface AgentStats {
  daily: { day: string; cost_usd: number; input_tokens: number; output_tokens: number }[];
}

interface AccountRow {
  id: string;
  name: string;
  is_authenticated: number;
  li_connections: number | null;
  li_pending: number | null;
  li_profile_views: number | null;
  li_stats_synced_at: string | null;
  li_profile: string | null;
  li_stats_source: string | null;
  li_views_period: string | null;
}

// ── Channel section header ─────────────────────────────────────────────────────

function ChannelHeader({ icon, label, color }: { icon: React.ReactNode; label: string; color: string }) {
  return (
    <div className="flex items-center gap-2 mb-2">
      <span className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-widest" style={{ color }}>
        {icon} {label}
      </span>
      <div className="flex-1 h-px bg-base-300/50" />
    </div>
  );
}

// ── KPI card ─────────────────────────────────────────────────────────────────

function KpiCard({
  label, value, sub, color, icon, pulse,
}: {
  label: string;
  value: number;
  sub?: string;
  color: string;
  icon: React.ReactNode;
  pulse?: boolean;
}) {
  return (
    <div
      className="relative bg-base-200 border border-base-300/50 rounded-xl p-4 overflow-hidden group hover:border-base-300 transition-colors"
      style={{ "--kpi-color": color } as React.CSSProperties}
    >
      <div
        className="absolute top-0 right-0 w-16 h-16 rounded-bl-3xl opacity-[0.06] transition-opacity group-hover:opacity-10"
        style={{ background: color }}
      />
      <div className="flex items-start justify-between mb-3">
        <span
          className="w-7 h-7 rounded-lg flex items-center justify-center text-xs shrink-0"
          style={{ background: `${color}18`, color }}
        >
          {icon}
        </span>
        {pulse && (
          <span className="flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full animate-pulse" style={{ background: color }} />
          </span>
        )}
      </div>
      <div className="tabular-nums font-semibold text-2xl text-base-content leading-none mb-1.5">
        {value.toLocaleString()}
      </div>
      <div className="text-xs text-base-content/70">{label}</div>
      {sub && <div className="text-xs mt-1" style={{ color }}>{sub}</div>}
    </div>
  );
}

// ── Funnel bar row ─────────────────────────────────────────────────────────────

function FunnelRow({
  icon, color, label, value, max,
}: {
  icon: React.ReactNode;
  color: string;
  label: string;
  value: number;
  max: number;
}) {
  const pct = max > 0 ? Math.max(2, (value / max) * 100) : 0;
  return (
    <div className="flex items-center gap-3 px-4 py-2.5 group">
      <span
        className="w-5 h-5 rounded flex items-center justify-center shrink-0"
        style={{ background: `${color}15`, color }}
      >
        {icon}
      </span>
      <span className="text-xs text-base-content/70 w-24 shrink-0">{label}</span>
      <div className="flex-1 h-1 bg-base-300/30 rounded-full overflow-hidden">
        <div
          className="h-full rounded-full transition-all duration-700"
          style={{ width: `${pct}%`, background: color }}
        />
      </div>
      <span className="text-sm font-semibold tabular-nums text-base-content w-10 text-right">
        {value.toLocaleString()}
      </span>
    </div>
  );
}

// ── Activity chart ────────────────────────────────────────────────────────────

const SERIES = [
  { key: "visits" as const,      color: "#1d4ed8", label: "Visits" },
  { key: "connections" as const, color: "#166534", label: "Connects" },
  { key: "messages" as const,    color: "#92400e", label: "Messages" },
  { key: "inmails" as const,     color: "#a21caf", label: "InMails" },
  { key: "emails" as const,      color: "#be185d", label: "Emails" },
];

const DAY_OPTIONS = [7, 14, 30, 90];

function ActivityChart({
  data, days, onDaysChange,
}: {
  data: DashboardStats["activity"];
  days: number;
  onDaysChange: (d: number) => void;
}) {
  const [activeSeries, setActiveSeries] = useState<Set<string>>(new Set(SERIES.map(s => s.key)));
  const maxVal = Math.max(
    ...data.flatMap(d => SERIES.filter(s => activeSeries.has(s.key)).map(s => d[s.key])),
    1
  );
  const labelEvery = days <= 7 ? 1 : days <= 14 ? 2 : days <= 30 ? 5 : 15;
  const gridLines = [0.25, 0.5, 0.75, 1];

  function toggleSeries(key: string) {
    setActiveSeries(prev => {
      const next = new Set(prev);
      if (next.has(key) && next.size > 1) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  return (
    <div className="bg-base-200 border border-base-300/50 rounded-xl p-5 flex flex-col" style={{ minHeight: 260 }} data-tour="dashboard-chart">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <span className="text-sm font-medium text-base-content">Activity</span>
          <div className="flex flex-wrap items-center gap-2">
            {SERIES.map(s => (
              <button
                key={s.key}
                onClick={() => toggleSeries(s.key)}
                aria-pressed={activeSeries.has(s.key)}
                className={`flex items-center gap-1.5 text-xs ${activeSeries.has(s.key) ? "" : "line-through"}`}
              >
                <span className="w-2 h-2 rounded-sm inline-block" style={{ background: s.color, opacity: activeSeries.has(s.key) ? 1 : 0.3 }} />
                <span style={{ color: activeSeries.has(s.key) ? s.color : undefined }} className="text-base-content/70">{s.label}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-0.5 bg-base-300/50 rounded-lg p-0.5">
          {DAY_OPTIONS.map(d => (
            <button
              key={d}
              onClick={() => onDaysChange(d)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-all ${
                days === d
                  ? "bg-base-100 text-base-content shadow-sm"
                  : "text-base-content/70 hover:text-base-content"
              }`}
            >
              {d}d
            </button>
          ))}
        </div>
      </div>

      {/* Chart */}
      <div className="relative flex-1" style={{ minHeight: 140 }}>
        {gridLines.map(g => (
          <div
            key={g}
            className="absolute left-0 right-0 border-t border-base-300/20"
            style={{ bottom: `${g * 100}%` }}
          />
        ))}

        <div className="absolute inset-0 flex items-end gap-0.5">
          {data.map((d, i) => {
            const showLabel = i % labelEvery === 0;
            return (
              <div key={d.day} className="flex flex-col items-center flex-1 min-w-0 group relative h-full justify-end">
                {/* Tooltip */}
                <div className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 bg-base-200 border border-base-300 shadow-md rounded-lg px-3 py-2 text-xs whitespace-nowrap opacity-0 group-hover:opacity-100 pointer-events-none z-10 shadow-xl transition-opacity">
                  <div className="text-base-content/70 mb-1.5 font-medium">{dayLabel(d.day)}</div>
                  {SERIES.filter(s => activeSeries.has(s.key)).map(s => (
                    <div key={s.key} className="flex items-center gap-2">
                      <span className="w-1.5 h-1.5 rounded-full" style={{ background: s.color }} />
                      <span style={{ color: s.color }}>{counted(Number(d[s.key]), s.label.toLowerCase())}</span>
                    </div>
                  ))}
                </div>
                {/* Bars */}
                <div className="flex items-end gap-px w-full">
                  {SERIES.filter(s => activeSeries.has(s.key)).map(s => (
                    <div
                      key={s.key}
                      className="flex-1 rounded-t-sm transition-all duration-300"
                      style={{
                        height: `${Math.max(2, (d[s.key] / maxVal) * 120)}px`,
                        background: s.color,
                        opacity: d[s.key] === 0 ? 0.08 : 0.75,
                      }}
                    />
                  ))}
                </div>
                {showLabel && (
                  <span className="text-[11px] text-base-content/70 mt-1 leading-none shrink-0 whitespace-nowrap">
                    {dayLabel(d.day)}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ── LinkedIn stats card ───────────────────────────────────────────────────────

const STALE_DAYS = 7;
const ageInDays = (utc: string) => (Date.now() - new Date(utc.replace(" ", "T") + "Z").getTime()) / 86_400_000;

function LinkedInCard({ account, onSynced }: { account: AccountRow | null; onSynced: () => Promise<void> }) {
  const [syncing, setSyncing] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mode = useServerMode();
  const { extension } = useLinkiExtension();
  const inBrowser = mode?.enabled === true && extension?.current === true && Boolean(account?.li_profile);
  // Where the server may use LinkedIn itself, its session can stand in when this browser has no extension.
  const onServer = mode?.server === true && extension === null && account?.is_authenticated === 1;

  async function sync() {
    if (!account) return;
    setSyncing(true); setError(null); setNote(null);
    try {
      if (inBrowser) {
        const { profile, profile_after, connections, pending, profile_views, period } = await numbersInBrowser(account.li_profile!, ({ step }) =>
          setNote(step === "sign-in" ? "Sign in to LinkedIn in the tab that opened. The sync continues by itself." : "Reading the numbers in a LinkedIn tab…"));
        const res = await linkiFetch(`/api/accounts/${account.id}/browser-stats`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ profile, profile_after, connections, pending, profile_views, period, extension_version: installedExtension() }),
        });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "The numbers could not be saved.");
      } else {
        await waitForStatsSync(
          () => linkiFetch(`/api/accounts/${account.id}/li-stats`, { method: "POST", signal: AbortSignal.timeout(15000) }),
          id => linkiFetch(`/api/accounts/${account.id}/li-stats?job=${encodeURIComponent(id)}`, { cache: "no-store", signal: AbortSignal.timeout(15000) }),
        );
      }
      await onSynced();
    } catch (e) {
      setError(e instanceof Error ? e.message : "The sync did not finish. The earlier numbers are unchanged.");
    } finally {
      setSyncing(false); setNote(null);
    }
  }

  const items = [
    { label: "Connections", value: account?.li_connections ?? null, color: "#166534", sub: null },
    { label: "Pending sent", value: account?.li_pending ?? null, color: "#92400e", sub: null },
    { label: "Profile views", value: account?.li_profile_views ?? null, color: "#1d4ed8", sub: account?.li_views_period ?? null },
  ];
  const syncedAt = account?.li_stats_synced_at ?? null;
  const missing = !account ? "Add a LinkedIn account in Settings to sync."
    : mode === null || extension === undefined ? null
    : !mode.enabled ? "Reading LinkedIn is turned off on this server."
    : inBrowser || onServer ? null
    : extension === null ? "The Linki extension is not running in this browser."
    : extension.twice ? "Two Linki extensions answer in this browser. Remove the older one."
    : !extension.current ? "The Linki extension in this browser has to be updated."
    : "No LinkedIn profile has been confirmed for this account yet.";

  return (
    <div className="bg-base-200 border border-base-300/50 rounded-xl p-4">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2 min-w-0">
          <RiLinkedinBoxLine size={14} className="text-base-content/70 shrink-0" />
          <span className="text-xs font-medium text-base-content/70 truncate">LinkedIn{account ? ` · ${account.name}` : ""}</span>
        </div>
        {account && (
          <button onClick={sync} disabled={syncing || !(inBrowser || onServer)} className="btn btn-ghost btn-xs">
            <FiRefreshCw size={11} className={syncing ? "animate-spin" : ""} />
            {syncing ? "Syncing" : "Sync"}
          </button>
        )}
      </div>

      <div className="grid grid-cols-3 gap-2">
        {items.map(s => (
          <div key={s.label} className="flex flex-col gap-1.5 bg-base-300/30 rounded-lg p-3">
            {s.value !== null
              ? <span className="text-xl font-semibold tabular-nums" style={{ color: s.color }}>{s.value.toLocaleString()}</span>
              : <span className="text-sm leading-7 font-semibold text-base-content/70" title="Not read yet">Unknown</span>
            }
            <span className="text-[11px] text-base-content/70">{s.label}{s.sub ? `, ${s.sub.toLowerCase()}` : ""}</span>
          </div>
        ))}
      </div>

      <p className="text-xs text-base-content/70 mt-3">
        {syncedAt
          ? <>Read {new Date(syncedAt.replace(" ", "T") + "Z").toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}{account?.li_stats_source === "browser" ? " from LinkedIn in the browser" : " by the server"}{ageInDays(syncedAt) > STALE_DAYS ? `. Older than ${STALE_DAYS} days; sync for current numbers.` : "."}</>
          : "Never read."}
      </p>
      {note && <p role="status" className="text-xs mt-2">{note}</p>}
      {error && <p role="alert" className="text-xs text-error mt-2">{error}</p>}
      {missing && <p className="text-xs text-base-content/70 mt-2">{missing} {account && mode?.enabled && <Link href="/setup" className="link link-primary">Open Setup</Link>}</p>}
    </div>
  );
}

// ── AI usage panel ────────────────────────────────────────────────────────────

function AiUsagePanel({ data, days }: { data: AgentStats["daily"]; days: number }) {
  const totalCost = data.reduce((s, d) => s + (d.cost_usd ?? 0), 0);
  const totalTokens = data.reduce((s, d) => s + (d.input_tokens ?? 0) + (d.output_tokens ?? 0), 0);
  const hasData = totalCost > 0 || totalTokens > 0;
  const maxCost = Math.max(...data.map(d => d.cost_usd ?? 0), 0.000001);
  const labelEvery = days <= 7 ? 1 : days <= 14 ? 2 : days <= 30 ? 5 : 15;

  return (
    <div className="bg-base-200 border border-base-300/50 rounded-xl p-4">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          <RiRobot2Line size={14} className="text-base-content/70" />
          <span className="text-xs font-medium text-base-content/70 uppercase tracking-widest">AI Usage</span>
        </div>
        {hasData && (
          <div className="flex items-center gap-3 text-xs">
            <span className="text-base-content/70 tabular-nums">{totalTokens.toLocaleString()} tokens</span>
            <span className="font-semibold tabular-nums" style={{ color: "#6d28d9" }}>${totalCost.toFixed(4)}</span>
          </div>
        )}
      </div>

      {!hasData ? (
        <p className="text-xs text-base-content/70 py-2">No AI usage in this period.</p>
      ) : (
        <div className="flex items-end gap-0.5" style={{ height: 52 }}>
          {data.map((d, i) => {
            const showLabel = i % labelEvery === 0;
            const height = Math.max(2, ((d.cost_usd ?? 0) / maxCost) * 44);
            return (
              <div key={d.day} className="flex flex-col items-center flex-1 group relative justify-end" style={{ height: "100%" }}>
                <div className="absolute bottom-full mb-1.5 left-1/2 -translate-x-1/2 bg-base-300 border border-base-300 rounded-lg px-2.5 py-1.5 text-xs whitespace-nowrap opacity-0 group-hover:opacity-100 pointer-events-none z-10 shadow-xl">
                  <div className="text-base-content/70 mb-1">{dayLabel(d.day)}</div>
                  <div style={{ color: "#6d28d9" }}>${(d.cost_usd ?? 0).toFixed(5)}</div>
                  <div className="text-base-content/70">{((d.input_tokens ?? 0) + (d.output_tokens ?? 0)).toLocaleString()} tok</div>
                </div>
                <div
                  className="w-full rounded-t-sm"
                  style={{ height, background: "#6d28d9", opacity: (d.cost_usd ?? 0) === 0 ? 0.08 : 0.65 }}
                />
                {showLabel && (
                  <span className="text-[11px] text-base-content/70 mt-1 leading-none">{dayLabel(d.day)}</span>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── Lists, with the next step of each ─────────────────────────────────────────

interface ListRow { id: string; name: string; target_count: number; email_count: number }

function ListsPanel({ lists }: { lists: ListRow[] }) {
  return (
    <section aria-labelledby="your-lists" className="bg-base-200 border border-base-300/50 rounded-xl overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-base-300/50">
        <h2 id="your-lists" className="text-sm font-medium">Your lists</h2>
        <Link prefetch={false} href="/lists?do=new" className="btn btn-primary btn-sm"><RiAddLine size={15} /> New list</Link>
      </div>
      {lists.length === 0
        ? <p className="px-4 py-8 text-sm text-base-content/70">No lists yet. A new list opens its import straight away: a Sales Navigator list or a CSV file.</p>
        : <div className="overflow-x-auto">
          <table className="table w-full text-sm">
            <thead><tr className="text-xs text-base-content/70"><th>List</th><th>Leads</th><th className="hidden sm:table-cell">With email</th><th aria-label="Actions" /></tr></thead>
            <tbody>
              {lists.map(l => (
                <tr key={l.id} className="border-base-300/50">
                  <td className="font-medium"><Link prefetch={false} href={`/lists/${l.id}`} className="hover:underline">{l.name}</Link></td>
                  <td className="tabular-nums">{l.target_count.toLocaleString()}</td>
                  <td className="tabular-nums hidden sm:table-cell">{l.email_count.toLocaleString()}</td>
                  <td><ListActions id={l.id} name={l.name} leads={l.target_count} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>}
    </section>
  );
}

// ── Filter bar ────────────────────────────────────────────────────────────────

function FilterBar({
  lists, workflows, listId, workflowId, onListChange, onWorkflowChange,
}: {
  lists: { id: string; name: string }[];
  workflows: { id: string; name: string }[];
  listId: string;
  workflowId: string;
  onListChange: (id: string) => void;
  onWorkflowChange: (id: string) => void;
}) {
  const hasFilter = listId || workflowId;
  return (
    <div className="flex items-center gap-2">
      <RiFilterLine size={12} className="text-base-content/70 shrink-0" />
      <select
        value={listId}
        onChange={(e) => { onListChange(e.target.value); if (e.target.value) onWorkflowChange(""); }}
        className={`h-7 px-2.5 rounded-lg text-xs border bg-base-200 transition-colors focus:outline-none cursor-pointer ${
          listId ? "border-primary/40 text-primary" : "border-base-300/50 text-base-content/70 hover:border-base-300"
        }`}
      >
        <option value="">All lists</option>
        {lists.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
      </select>
      <select
        value={workflowId}
        onChange={(e) => { onWorkflowChange(e.target.value); if (e.target.value) onListChange(""); }}
        className={`h-7 px-2.5 rounded-lg text-xs border bg-base-200 transition-colors focus:outline-none cursor-pointer ${
          workflowId ? "border-primary/40 text-primary" : "border-base-300/50 text-base-content/70 hover:border-base-300"
        }`}
      >
        <option value="">All campaigns</option>
        {workflows.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
      </select>
      {hasFilter && (
        <button
          onClick={() => { onListChange(""); onWorkflowChange(""); }}
          className="h-7 px-2 rounded-lg text-xs text-base-content/70 hover:text-base-content hover:bg-base-300/50 transition-colors"
        >
          Clear
        </button>
      )}
    </div>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────

export default function Dashboard() {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [agentStats, setAgentStats] = useState<AgentStats | null>(null);
  // Open-core: the AI usage panel reflects the premium AI writer — hidden in the public build.
  const [hasPremium, setHasPremium] = useState(true);
  const [error, setError] = useState(false);
  const [days, setDays] = useState(7);
  const [account, setAccount] = useState<AccountRow | null>(null);
  const [listId, setListId] = useState("");
  const [workflowId, setWorkflowId] = useState("");
  const [lists, setLists] = useState<ListRow[] | null>(null);

  useEffect(() => {
    linkiFetch("/api/lists", { cache: "no-store" }).then(r => { if (!r.ok) throw new Error(); return r.json(); }).then(setLists).catch(() => setError(true));
  }, []);

  const loadAccount = useCallback(async () => {
    const res = await linkiFetch("/api/accounts", { cache: "no-store" });
    if (!res.ok) return;
    const accounts = await res.json() as AccountRow[];
    // The account whose profile was confirmed comes first; it is the one this browser can read.
    setAccount(accounts.find(a => a.li_profile) ?? accounts.find(a => a.is_authenticated === 1) ?? accounts[0] ?? null);
  }, []);
  useEffect(() => {
    // Loading the account from the server.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadAccount().catch(() => {});
  }, [loadAccount]);

  useEffect(() => {
    linkiFetch("/api/premium-status").then((r) => r.ok ? r.json() : null)
      .then((d) => { if (d) setHasPremium(!!d.hasPremium); }).catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams({ days: String(days) });
    if (listId) params.set("list_id", listId);
    if (workflowId) params.set("workflow_id", workflowId);

    Promise.all([
      linkiFetch(`/api/dashboard/stats?${params}`, { cache: "no-store" }).then(r => { if (!r.ok) throw new Error("Dashboard request failed"); return r.json(); }),
      linkiFetch(`/api/dashboard/agent-stats?days=${days}`, { cache: "no-store" }).then(r => { if (!r.ok) throw new Error("Agent stats request failed"); return r.json(); }),
    ])
      .then(([s, a]) => { if (!cancelled) { setStats(s); setAgentStats(a); setError(false); } })
      .catch(() => { if (!cancelled) setError(true); });
    return () => { cancelled = true; };
  }, [days, listId, workflowId]);

  if (error) return <div className="text-error text-sm">Failed to load dashboard.</div>;

  if (!stats || !lists) {
    return (
      <div className="flex items-center gap-2 text-base-content/70 text-sm py-10">
        <span className="loading loading-spinner loading-xs" />
        Loading…
      </div>
    );
  }

  const { totals, today } = stats;
  const acceptanceRate = totals.connections_requested > 0
    ? Math.round((totals.connected / totals.connections_requested) * 100) : 0;
  const replyRate = totals.messages_sent > 0
    ? Math.round((totals.replies_received / totals.messages_sent) * 100) : 0;
  const emailReplyRate = totals.emails_sent > 0
    ? Math.round((totals.email_replies / totals.emails_sent) * 100) : 0;
  const maxFunnelValue = totals.total_targets;
  // A page of zeros says nothing. The outreach numbers appear once there is something to count, or when a filter asks for them.
  const outreach = Boolean(listId || workflowId) || [totals.active_runs, totals.profiles_visited, totals.connections_requested, totals.messages_sent, totals.inmails_sent, totals.replies_received, totals.emails_sent, totals.email_replies].some(n => n > 0);

  return (
    <>
    <Head>
      <title>Dashboard — Linki</title>
      <meta name="robots" content="noindex, nofollow" />
    </Head>

    <div className="space-y-5">

      {/* ── Header ── */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-base-content">Dashboard</h1>
          <p className="text-base-content/70 text-sm mt-0.5">Your lists and what to do next. Numbers come from Linki, not live from LinkedIn.</p>
        </div>

        {outreach && <div className="flex flex-wrap items-center gap-3" data-tour="dashboard-filters">
          {/* Filters */}
          <FilterBar
            lists={stats.lists}
            workflows={stats.workflows}
            listId={listId}
            workflowId={workflowId}
            onListChange={setListId}
            onWorkflowChange={setWorkflowId}
          />

          {/* Today pills */}
          <div className="flex flex-wrap items-center gap-1.5 pl-2 border-l border-base-300/40">
            <span className="text-xs text-base-content/70 mr-0.5">Today</span>
            {[
              { label: counted(today.visits_today, "visits"),       color: "#1d4ed8" },
              { label: counted(today.connections_today, "connects"), color: "#166534" },
              { label: counted(today.messages_today, "messages"),   color: "#92400e" },
              { label: counted(today.inmails_today, "inmails"),     color: "#7e22ce" },
              { label: counted(today.emails_today, "emails"), color: "#be123c" },
            ].map(p => (
              <span
                key={p.label}
                className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium"
                style={{ background: `${p.color}15`, color: p.color }}
              >
                {p.label}
              </span>
            ))}
          </div>
        </div>}
      </div>

      <div className="grid gap-4 grid-cols-1 xl:grid-cols-[minmax(0,1fr)_320px] items-start">
        <ListsPanel lists={lists} />
        <div id="account" className="scroll-mt-20"><LinkedInCard account={account} onSynced={loadAccount} /></div>
      </div>

      {!outreach && <p className="text-sm text-base-content/70">No outreach yet. Its numbers appear here after the first campaign step. <Link prefetch={false} href="/workflows" className="link link-primary">Open Campaigns</Link></p>}

      {outreach && <>
      {/* ── KPI rows — LinkedIn then Email ── */}
      <div className="space-y-3">
        {/* LinkedIn */}
        <div>
          <ChannelHeader
            icon={<RiLinkedinBoxLine size={11} />}
            label="LinkedIn"
            color="#1d4ed8"
          />
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <KpiCard
              label="Profiles visited"
              value={totals.profiles_visited}
              color="#1d4ed8"
              icon={<FiEye size={13} />}
            />
            <KpiCard
              label="Connections sent"
              value={totals.connections_requested}
              sub={acceptanceRate > 0 ? `${acceptanceRate}% accepted` : undefined}
              color="#166534"
              icon={<FiUserPlus size={13} />}
              pulse={totals.active_runs > 0}
            />
            <KpiCard
              label="Messages sent"
              value={totals.messages_sent}
              sub={replyRate > 0 ? `${replyRate}% replied` : undefined}
              color="#92400e"
              icon={<FiMessageSquare size={13} />}
            />
            <KpiCard
              label="InMails sent"
              value={totals.inmails_sent}
              color="#a21caf"
              icon={<RiLinkedinBoxLine size={13} />}
            />
            <KpiCard
              label="LI Replies"
              value={totals.replies_received}
              color="#7e22ce"
              icon={<FiRepeat size={13} />}
            />
          </div>
        </div>

        {/* Email */}
        <div>
          <ChannelHeader
            icon={<RiMailSendLine size={11} />}
            label="Email"
            color="#be185d"
          />
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <KpiCard
              label="Emails sent"
              value={totals.emails_sent}
              sub={emailReplyRate > 0 ? `${emailReplyRate}% replied` : undefined}
              color="#be185d"
              icon={<RiMailSendLine size={13} />}
            />
            <KpiCard
              label="Email replies"
              value={totals.email_replies}
              color="#166534"
              icon={<RiReplyLine size={13} />}
            />
            <KpiCard
              label="Total targets"
              value={totals.total_targets}
              color="#475569"
              icon={<FiUsers size={13} />}
            />
            <KpiCard
              label="Connected"
              value={totals.connected}
              color="#166534"
              icon={<FiUserPlus size={13} />}
            />
          </div>
        </div>
      </div>

      {/* ── Second row: funnel left, chart right ── */}
      <div className="grid gap-4 grid-cols-1 lg:grid-cols-[260px_minmax(0,1fr)]">

        {/* Left: funnel + AI */}
        <div className="space-y-3">
          {/* Funnel */}
          <div className="bg-base-200 border border-base-300/50 rounded-xl overflow-hidden" data-tour="dashboard-funnel">
            <div className="px-4 py-2.5 border-b border-base-300/30">
              <span className="text-xs font-medium text-base-content/70 uppercase tracking-widest">Funnel</span>
            </div>
            <div className="divide-y divide-base-300/20 py-1">
              <FunnelRow icon={<FiUsers size={11} />}        color="#475569" label="Targets"        value={totals.total_targets}       max={maxFunnelValue} />
              <FunnelRow icon={<FiUserPlus size={11} />}     color="#166534" label="Connected"      value={totals.connected}           max={maxFunnelValue} />
              <FunnelRow icon={<FiRepeat size={11} />}       color="#7e22ce" label="LI replies"     value={totals.replies_received}    max={maxFunnelValue} />
              <FunnelRow icon={<RiMailSendLine size={11} />} color="#be185d" label="Emails sent"    value={totals.emails_sent}         max={maxFunnelValue} />
              <FunnelRow icon={<RiReplyLine size={11} />}    color="#166534" label="Email replies"  value={totals.email_replies}       max={maxFunnelValue} />
            </div>
          </div>

          {/* AI usage mini */}
          {hasPremium && agentStats && <AiUsagePanel data={agentStats.daily} days={days} />}
        </div>

        {/* Right: activity chart */}
        <ActivityChart data={stats.activity} days={days} onDaysChange={setDays} />
      </div>
      </>}
    </div>
    </>
  );
}

