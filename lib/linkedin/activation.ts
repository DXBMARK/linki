import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import { linkedinServerAvailable } from "./access-policy.ts";
import { variableProblem } from "../template.ts";

const LINKEDIN_STEPS = "('visit', 'connect', 'message', 'sales_inmail')";
const hasStep = (db: Database.Database, workflowId: string | null, types: string) =>
  db.prepare(`SELECT 1 FROM workflow_steps WHERE workflow_id = ? AND step_type IN ${types} LIMIT 1`).get(workflowId) !== undefined;

const SERVER_OFF = "Automatic LinkedIn actions are turned off on this server.";

/**
 * Why a campaign cannot start, or null. A campaign that cannot work must not be shown as running.
 * One with only email steps needs a mailbox. It does not need a LinkedIn session.
 */
export function campaignStartProblem(db: Database.Database, campaign: { workflowId: string | null; accountId: string | null; hasMailbox: boolean }): string | null {
  const linkedin = hasStep(db, campaign.workflowId, LINKEDIN_STEPS), email = hasStep(db, campaign.workflowId, "('email')");
  if (!linkedin && !email) return "Add at least one step to this campaign first.";
  if (db.prepare("SELECT 1 FROM workflow_steps WHERE workflow_id = ? AND step_type = 'email' AND COALESCE(ai_enabled, 0) = 0 AND (trim(COALESCE(email_subject, '')) = '' OR (trim(COALESCE(email_body, '')) = '' AND NOT EXISTS (SELECT 1 FROM workflow_step_templates t WHERE t.step_id = workflow_steps.id))) LIMIT 1").get(campaign.workflowId))
    return "An email step has no subject or no text. Complete it first.";
  const texts = db.prepare(
    `SELECT s.connect_note, s.message_body, s.email_subject, s.email_body, t.body AS template FROM workflow_steps s
     LEFT JOIN templates t ON t.id = s.template_id OR t.id IN (SELECT template_id FROM workflow_step_templates WHERE step_id = s.id)
     WHERE s.workflow_id = ? AND COALESCE(s.ai_enabled, 0) = 0`
  ).all(campaign.workflowId) as Record<string, string | null>[];
  const unknown = variableProblem(...texts.flatMap(Object.values));
  if (unknown) return `A step would send a field that has no value. ${unknown}`;
  if (!linkedin && !campaign.hasMailbox) return "Choose a mailbox to send from first. Mailboxes are added under Settings, Email.";
  if (linkedin && !linkedinServerAvailable()) return `${SERVER_OFF} Remove the LinkedIn steps to run this as an email campaign.`;
  if (!linkedin) return null;
  const account = db.prepare("SELECT name, is_authenticated FROM accounts WHERE id = ?").get(campaign.accountId) as { name: string; is_authenticated: number } | undefined;
  if (!account) return "Choose an account for this campaign first. Accounts are added under Settings, LinkedIn.";
  return account.is_authenticated ? null : `${account.name} is not signed in to LinkedIn on this server. Sign in under Settings, then start the campaign.`;
}

/** Running campaigns are paused, with the reason in their log. */
export function pauseCampaigns(db: Database.Database, which: "all" | "signed_out" | "linkedin", reason: string): number {
  const runs = db.prepare(
    `SELECT r.id FROM runs r LEFT JOIN accounts a ON a.id = r.account_id
     WHERE r.status = 'running' AND (? = 'all' OR (
       EXISTS (SELECT 1 FROM workflow_steps s WHERE s.workflow_id = r.workflow_id AND s.step_type IN ${LINKEDIN_STEPS})
       AND (? = 'linkedin' OR COALESCE(a.is_authenticated, 0) = 0)))`
  ).all(which, which) as { id: string }[];
  db.transaction(() => {
    for (const { id } of runs) {
      db.prepare("UPDATE runs SET status = 'paused' WHERE id = ? AND status = 'running'").run(id);
      db.prepare("INSERT INTO logs (id, run_id, target_id, level, message) VALUES (?, ?, NULL, 'warn', ?)").run(randomUUID(), id, reason);
    }
  })();
  return runs.length;
}

/** Pauses the campaigns whose LinkedIn steps cannot work right now. Email campaigns go on. */
export function pauseBlockedCampaigns(db: Database.Database): void {
  if (!linkedinServerAvailable()) pauseCampaigns(db, "linkedin", `Paused: ${SERVER_OFF} Remove the LinkedIn steps to run this as an email campaign.`);
  else pauseCampaigns(db, "signed_out", "Paused: this LinkedIn account is no longer signed in. Sign in under Settings, then resume.");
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
