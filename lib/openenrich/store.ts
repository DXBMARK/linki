import { createHash } from "node:crypto";
import type { Evidence, Outcome } from "./evidence.ts";

// Jobs and results in PostgreSQL, through the functions of the Lead Intelligence schema ("ne").
// Its keys make every step safe to repeat: the same Linki job is always the same PostgreSQL job.

export interface Sql { query(sql: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> }
export interface Database extends Sql { transaction<T>(work: (sql: Sql) => Promise<T>): Promise<T> }
export interface Person { target_id: string; first_name: string; last_name: string; company: string | null; title: string | null; domain: string }
export interface Claimed extends Omit<Person, "target_id" | "title" | "domain"> { domain: string | null; item_id: string; lease_token: string }
export interface Result { target_id: string; outcome: Outcome; email: string | null; evidence: Evidence | null; verified_at: string | null }

const sha = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const LEASE_SECONDS = 180, ATTEMPTS = 3;
/** The Lead Intelligence schema has fewer results. The exact outcome is in the evidence. */
const STATUS: Record<Outcome, string> = { verified: "verified", candidate: "unknown", catch_all: "unknown", unknown: "unknown", needs_review: "unknown", not_found: "not_found", failed: "failed", excluded: "excluded" };

export function leadStore(db: Database, project: string) {
  return {
    async open(jobId: string, people: Person[]): Promise<string> {
      const key = `linki:${jobId}`;
      return db.transaction(async sql => {
        // operational_meta stays empty: lists that have it belong to the other intake service.
        const added = (await sql.query("INSERT INTO ne.lead_lists(project_id,name,source_key,payload_hash,authorization_ref) VALUES($1,$2,$2,$3,'linki-operator') ON CONFLICT(project_id,source_key) DO NOTHING RETURNING id", [project, key, sha(people)])).rows[0];
        const list = added ?? (await sql.query("SELECT id FROM ne.lead_lists WHERE project_id=$1 AND source_key=$2", [project, key])).rows[0];
        // People are recorded once, with the job. Someone deleted from Linki later must not stop the others.
        for (const [i, p] of added ? people.entries() : []) {
          const profile = `linki:${p.target_id}:${sha([p.first_name, p.last_name, p.company, p.title, p.domain]).slice(0, 16)}`;
          await sql.query("INSERT INTO ne.leads(project_id,profile_key,first_name,last_name,company_name,company_domain,job_title) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(project_id,profile_key) DO NOTHING",
            [project, profile, p.first_name, p.last_name, p.company?.slice(0, 250) ?? null, p.domain || null, p.title?.slice(0, 250) ?? null]);
          await sql.query("INSERT INTO ne.lead_list_members(project_id,list_id,lead_id,source_row) SELECT $1,$2,id,$4 FROM ne.leads WHERE project_id=$1 AND profile_key=$3 ON CONFLICT DO NOTHING", [project, list.id, profile, i + 1]);
        }
        return String((await sql.query("SELECT ne.create_job($1::uuid,$2::uuid,$3::text,$4::int) AS id", [project, list.id, key, ATTEMPTS])).rows[0].id);
      });
    },
    async claim(remote: string): Promise<Claimed[]> {
      const { rows } = await db.query("SELECT item_id, lease_token, first_name, last_name, company_name AS company, company_domain AS domain FROM ne.claim_items($1::uuid,$2::uuid,1,$3::int)", [project, remote, LEASE_SECONDS]);
      return rows as unknown as Claimed[];
    },
    async finish(remote: string, item: Claimed, evidence: Evidence): Promise<void> {
      const verified = evidence.outcome === "verified";
      await db.query("SELECT ne.finish_item($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::text,$6::text,$7::text,$8::timestamptz,$9::jsonb)",
        [project, remote, item.item_id, item.lease_token, STATUS[evidence.outcome], verified ? evidence.candidate : null, evidence.provider, verified ? evidence.checked_at : null, JSON.stringify(evidence)]);
    },
    /** Puts the item back for a later attempt. After the last attempt PostgreSQL marks it as failed. */
    async retry(remote: string, item: Claimed, code: string): Promise<void> {
      await db.query("SELECT ne.finish_item($1::uuid,$2::uuid,$3::uuid,$4::uuid,'retry',NULL,NULL,NULL,$5::jsonb)", [project, remote, item.item_id, item.lease_token, JSON.stringify({ error_code: code })]);
    },
    async finished(remote: string): Promise<boolean> {
      const { rows } = await db.query("SELECT state FROM ne.processing_jobs WHERE project_id=$1 AND id=$2", [project, remote]);
      return rows[0]?.state === "completed" || rows[0]?.state === "cancelled";
    },
    async results(remote: string): Promise<Result[]> {
      const { rows } = await db.query(
        `SELECT l.profile_key, e.status, e.email, e.verified_at, CASE WHEN e.status = 'excluded' THEN NULL ELSE r.evidence END AS evidence
         FROM ne.export_rows($1::uuid,$2::uuid) e JOIN ne.leads l ON l.project_id=$1 AND l.id=e.lead_id
         LEFT JOIN ne.job_items i ON i.project_id=$1 AND i.job_id=$2 AND i.lead_id=e.lead_id
         LEFT JOIN ne.enrichment_results r ON r.project_id=$1 AND r.job_id=$2 AND r.item_id=i.id ORDER BY e.source_row`, [project, remote]);
      return rows.map(row => {
        const evidence = (row.evidence as Evidence | null)?.outcome ? row.evidence as Evidence : null;
        const outcome: Outcome = row.status === "excluded" || row.status === "failed" || row.status === "verified" ? row.status : evidence?.outcome ?? "unknown";
        return { target_id: String(row.profile_key).split(":")[1], outcome, email: outcome === "verified" ? String(row.email) : null, evidence, verified_at: row.verified_at ? new Date(row.verified_at as string).toISOString() : null };
      });
    },
  };
}
export type LeadStore = ReturnType<typeof leadStore>;
