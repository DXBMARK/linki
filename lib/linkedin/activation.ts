import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";

/** Why a campaign on this account cannot start, or null. A campaign that cannot work must not be shown as running. */
export function campaignStartProblem(db: Database.Database, accountId: string | null): string | null {
  const account = db.prepare("SELECT name, is_authenticated FROM accounts WHERE id = ?").get(accountId) as { name: string; is_authenticated: number } | undefined;
  if (!account) return "Choose a LinkedIn account for this campaign first.";
  return account.is_authenticated ? null : `${account.name} is not signed in to LinkedIn on this server. Sign in under Settings, then start the campaign.`;
}

/** Running campaigns that cannot work right now are paused, with the reason in their log. */
export function pauseCampaigns(db: Database.Database, which: "all" | "signed_out", reason: string): number {
  const runs = db.prepare(
    `SELECT r.id FROM runs r LEFT JOIN accounts a ON a.id = r.account_id
     WHERE r.status = 'running' AND (? = 'all' OR COALESCE(a.is_authenticated, 0) = 0)`
  ).all(which) as { id: string }[];
  db.transaction(() => {
    for (const { id } of runs) {
      db.prepare("UPDATE runs SET status = 'paused' WHERE id = ? AND status = 'running'").run(id);
      db.prepare("INSERT INTO logs (id, run_id, target_id, level, message) VALUES (?, ?, NULL, 'warn', ?)").run(randomUUID(), id, reason);
    }
  })();
  return runs.length;
}

const KEY = "linkedin_automation_activated_at";

/**
 * The runner resumes every 'running' campaign and scheduled import at boot. Work left over
 * from before automation was switched off must not restart by itself, so the first enabled
 * boot pauses it once. Later boots leave operator-started work alone.
 */
export function pauseLeftoverWorkOnce(db: Database.Database): { paused: number; canceled: number } | null {
  return db.transaction(() => {
    if (db.prepare("SELECT 1 FROM app_settings WHERE key = ?").get(KEY)) return null;
    const paused = db.prepare("UPDATE runs SET status = 'paused' WHERE status = 'running'").run().changes;
    const canceled = db.prepare(
      `UPDATE list_imports SET status = 'canceled', cancel_requested = 1, finished_at = datetime('now')
       WHERE status IN ('scheduled', 'running') AND source = 'linkedin'`
    ).run().changes;
    db.prepare("INSERT INTO app_settings (key, value, updated_at) VALUES (?, datetime('now'), datetime('now'))").run(KEY);
    return { paused, canceled };
  })();
}
