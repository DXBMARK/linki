import type DatabaseType from "better-sqlite3";
import { Pool } from "pg";
import { everyoneAllowed } from "@/lib/limits";
import { pilotMode } from "@/lib/pilot";
import { finderAnswers, openEnrich, publicWebsite, type FinderAnswer } from "./client.ts";
import { runEnrichment, type Scope, type Workers } from "./jobs.ts";
import { siteReader, type SiteReader } from "./site.ts";
import { leadStore, type Database } from "./store.ts";

// Server-only. Reads the connection from the environment. Nothing here is ever sent to a browser.

const PILOT_CONTACTS = 3, COHORT_MAX = 100, COHORT_JOB = 25;
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function settings() {
  const { LINKI_OPENENRICH_URL: url, LINKI_OPENENRICH_TOKEN: token, LINKI_LEADS_DB_HOST: host, LINKI_LEADS_DB_PASSWORD: password, LINKI_LEADS_PROJECT: project } = process.env;
  if (!url || !token || !host || !password || !project || !UUID.test(project)) return null;
  return { url, token, host, password, project, database: process.env.LINKI_LEADS_DB_NAME || "northern_staging", user: process.env.LINKI_LEADS_DB_USER || "ne_runtime" };
}
export const enrichmentConfigured = () => settings() !== null;

/** Whom the email finder may look up. Everyone only when this server says so, otherwise the contacts the owner approved by ID.
 *  The pilot covers exactly three. */
export function enrichmentScope(): Scope {
  if (everyoneAllowed()) return { approved: null, max: 100 };
  const approved = [...new Set((process.env.LINKI_ENRICH_APPROVED ?? "").split(",").map(id => id.trim()).filter(id => UUID.test(id)))];
  if (pilotMode()) return { approved: approved.length === PILOT_CONTACTS ? approved : [], max: PILOT_CONTACTS };
  return { approved: approved.length <= COHORT_MAX ? approved : [], max: COHORT_JOB, total: null };
}

// The reader keeps a website for a few minutes, so colleagues are looked up without asking for the same pages again.
const shared = globalThis as { linkiLeadsPool?: Pool; linkiSiteReader?: SiteReader };
function database(): Database {
  const s = settings()!;
  if (!shared.linkiLeadsPool) {
    shared.linkiLeadsPool = new Pool({ host: s.host, user: s.user, password: s.password, database: s.database, max: 3, connectionTimeoutMillis: 5_000, statement_timeout: 15_000, idleTimeoutMillis: 30_000, application_name: "linki" });
    // A dropped idle connection must not end the process. The next query opens a new one.
    shared.linkiLeadsPool.on("error", () => console.error("[enrichment] database connection lost"));
  }
  const pool = shared.linkiLeadsPool;
  return {
    query: (sql, values) => pool.query(sql, values as unknown[]),
    async transaction(work) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await work({ query: (sql, values) => client.query(sql, values as unknown[]) });
        await client.query("COMMIT");
        return result;
      } catch (error) { await client.query("ROLLBACK").catch(() => {}); throw error; }
      finally { client.release(); }
    },
  };
}

function workers(): Workers | null {
  const s = settings();
  return s && { store: leadStore(database(), s.project), find: openEnrich({ url: s.url, token: s.token }), reader: (shared.linkiSiteReader ??= siteReader()), publicWebsite };
}
/** Starts or continues the work in the background. The request that asked for it does not wait. */
export function carryOn(db: DatabaseType.Database, id: string): void {
  const w = workers();
  if (w) void runEnrichment(db, id, w);
}
const within = <T,>(work: Promise<T>, late: T) => Promise.race([work, new Promise<T>(resolve => setTimeout(() => resolve(late), 3_000).unref())]);
/** Whether the result database answers right now. */
async function databaseAnswers(): Promise<boolean> {
  const s = settings();
  if (!s) return false;
  return within(database().query("SELECT 1 FROM ne.projects WHERE id = $1", [s.project]).then(r => r.rows.length === 1).catch(() => false), false);
}
export interface FinderState { database: boolean; service: FinderAnswer }
/** Two separate questions. Neither answer looks anyone up, and one that works says nothing about the other. */
export async function finderState(): Promise<FinderState> {
  const s = settings();
  if (!s) return { database: false, service: "unknown" };
  const [database, service] = await Promise.all([databaseAnswers(), finderAnswers({ url: s.url, token: s.token })]);
  return { database, service };
}
