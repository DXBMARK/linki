import type DatabaseType from "better-sqlite3";

// Lists that say nothing about which LinkedIn account they came from. This only reads: linking one stays a person's decision.

type DB = Pick<DatabaseType.Database, "prepare">;
export interface UnboundList {
  id: string; name: string; members: number; created_at: string | null;
  /** Whether a LinkedIn list link is saved with it. */
  has_link: boolean;
  /** How often it was read or imported, and the last time that worked. */
  records: number; last_read_at: string | null; last_read_source: string | null;
  proposed: { id: string; name: string; lists_now: number; lists_after: number } | null;
  reason: string;
  conflicts: string[];
}
const linkedInList = (url: string | null) => /\/people\/(\d+)/.exec(url ?? "")?.[1] ?? null;

/** What linking would change, without changing it. An account is proposed only when the list's own records name it.
 * A list that never came from LinkedIn, such as one from a file, needs no account and is left out. */
export function unboundLists(db: DB): UnboundList[] {
  const accounts = new Map((db.prepare("SELECT a.id, a.name, (SELECT count(*) FROM lists l WHERE l.account_id = a.id) lists FROM accounts a").all() as { id: string; name: string; lists: number }[]).map(a => [a.id, a]));
  const bound = db.prepare("SELECT name, sales_nav_url url FROM lists WHERE account_id IS NOT NULL").all() as { name: string; url: string | null }[];
  const rows = db.prepare(
    `SELECT l.id, l.name, l.created_at, l.sales_nav_url url, (SELECT count(*) FROM list_targets t WHERE t.list_id = l.id) members,
            (SELECT count(DISTINCT t.target_id) FROM list_targets t JOIN list_targets o ON o.target_id = t.target_id AND o.list_id <> t.list_id WHERE t.list_id = l.id) shared
     FROM lists l WHERE l.account_id IS NULL
       AND (COALESCE(l.sales_nav_url, '') <> '' OR EXISTS (SELECT 1 FROM list_imports i WHERE i.list_id = l.id) OR EXISTS (SELECT 1 FROM browser_jobs j WHERE j.list_id = l.id))
     ORDER BY l.created_at, l.id`).all() as { id: string; name: string; created_at: string | null; url: string | null; members: number; shared: number }[];
  const reads = db.prepare(
    `SELECT account_id, status, source, COALESCE(finished_at, started_at) at FROM list_imports WHERE list_id = ?
     UNION ALL SELECT account_id, status, 'browser', COALESCE(finished_at, started_at) FROM browser_jobs WHERE list_id = ? ORDER BY at DESC`);
  return rows.map(row => {
    const records = reads.all(row.id, row.id) as { account_id: string | null; status: string; source: string | null; at: string }[];
    const worked = records.filter(r => r.status === "done"), named = [...new Set(worked.map(r => r.account_id).filter((id): id is string => id !== null))];
    const account = named.length === 1 ? accounts.get(named[0]) : undefined;
    const tried = [...new Set(records.filter(r => r.status !== "done" && r.account_id).map(r => r.account_id))].length;
    const conflicts: string[] = [], key = linkedInList(row.url), same = key ? bound.filter(b => linkedInList(b.url) === key) : [];
    if (named.length > 1) conflicts.push("Its records name more than one account.");
    if (named.length === 1 && !account) conflicts.push("The account in its records no longer exists.");
    for (const other of same) conflicts.push(`${other.name} already uses the same LinkedIn list.`);
    if (row.shared) conflicts.push(`${row.shared} of its people are also in another list.`);
    return {
      id: row.id, name: row.name, members: row.members, created_at: row.created_at, has_link: row.url !== null,
      records: records.length, last_read_at: worked[0]?.at ?? null, last_read_source: worked[0]?.source ?? null,
      proposed: account ? { id: account.id, name: account.name, lists_now: account.lists, lists_after: account.lists + 1 } : null,
      reason: account ? "A completed read of this list was recorded for this account."
        : named.length > 1 ? "Only a person can tell which account it belongs to."
        : tried ? "An account appears only in reads that did not finish, so it proves nothing."
        : "Nothing recorded says which LinkedIn account it came from.",
      conflicts,
    };
  });
}
