import type Database from "better-sqlite3";

/** One membership count and one deterministic active campaign per list. */
export function getListSummaries(db: Database.Database) {
  return db.prepare(`
    SELECT l.*,
           (SELECT COUNT(*) FROM list_targets lt WHERE lt.list_id = l.id) AS target_count,
           (SELECT COUNT(*) FROM list_targets lt JOIN targets t ON t.id = lt.target_id WHERE lt.list_id = l.id AND t.email <> '') AS email_count,
           ar.id AS active_run_id, ar.status AS active_run_status,
           w.name AS active_workflow_name
    FROM lists l
    LEFT JOIN runs ar ON ar.id = (
      SELECT r.id FROM runs r
      WHERE r.list_id = l.id AND r.status IN ('running', 'paused')
      ORDER BY CASE r.status WHEN 'running' THEN 0 ELSE 1 END,
               r.created_at DESC, r.id DESC
      LIMIT 1
    )
    LEFT JOIN workflows w ON w.id = ar.workflow_id
    ORDER BY l.created_at DESC, l.id DESC
  `).all();
}
