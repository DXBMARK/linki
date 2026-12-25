import type { Database } from "better-sqlite3";

/** The mailboxes as the pages show them. Passwords never leave the server. */
export const listEmailAccounts = (db: Database) => db.prepare(`
  SELECT ea.id, ea.name, ea.from_email, ea.from_name, ea.reply_to, ea.parent_account_id,
         ea.smtp_host, ea.smtp_port, ea.smtp_secure,
         ea.imap_host, ea.imap_port, ea.username, ea.imap_username,
         ea.daily_email_limit, ea.active_hours_start, ea.active_hours_end,
         ea.timezone, ea.working_days, ea.is_verified, ea.connection_test, ea.signature,
         ea.ramp_up_enabled, ea.ramp_start_date, ea.created_at,
         (SELECT COUNT(DISTINCT rp.run_id) FROM run_profiles rp
          JOIN runs r ON rp.run_id = r.id
          WHERE rp.email_account_id = ea.id
          AND r.status IN ('running', 'paused')) AS active_run_count
  FROM email_accounts ea ORDER BY ea.created_at DESC
`).all();
