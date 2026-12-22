import type Database from "better-sqlite3";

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
