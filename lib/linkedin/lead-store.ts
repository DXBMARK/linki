import type DatabaseType from "better-sqlite3";
import { randomUUID } from "node:crypto";
import type { ScrapedProfile } from "@/lib/linkedin/scraper";
import type { BrowserImport } from "@/lib/linkedin/browser-leads";

/** Save scraped leads to a list. A lead already known by its Sales Navigator ID is updated, never duplicated.
 *  A detail this import did not see keeps the value already stored. */
export function insertProfiles(db: DatabaseType.Database, listId: string, profiles: ScrapedProfile[]): { imported: number; skipped: number } {
  const insertTarget = db.prepare(
    `INSERT INTO targets (
       id, linkedin_url, sales_nav_url, first_name, last_name, full_name,
       title, company, location, degree,
       object_urn, summary, open_link, company_industry, company_location,
       tenure_months, spotlight_badges
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(linkedin_url) DO UPDATE SET
       sales_nav_url = excluded.sales_nav_url,
       first_name = excluded.first_name,
       last_name = excluded.last_name,
       full_name = excluded.full_name,
       title = COALESCE(excluded.title, targets.title),
       company = COALESCE(excluded.company, targets.company),
       location = COALESCE(excluded.location, targets.location),
       degree = COALESCE(excluded.degree, targets.degree),
       object_urn = COALESCE(excluded.object_urn, targets.object_urn),
       summary = COALESCE(excluded.summary, targets.summary),
       open_link = CASE WHEN excluded.object_urn IS NULL THEN targets.open_link ELSE excluded.open_link END,
       company_industry = COALESCE(excluded.company_industry, targets.company_industry),
       company_location = COALESCE(excluded.company_location, targets.company_location),
       tenure_months = COALESCE(excluded.tenure_months, targets.tenure_months),
       spotlight_badges = COALESCE(excluded.spotlight_badges, targets.spotlight_badges)`
  );
  const insertLink = db.prepare("INSERT OR IGNORE INTO list_targets (list_id, target_id) VALUES (?, ?)");
  const findTarget = db.prepare("SELECT id FROM targets WHERE linkedin_url = ?");
  // The part of a Sales Navigator lead URL after the first comma changes between searches; the lead ID does not.
  const findByLead = db.prepare(
    "SELECT linkedin_url FROM targets WHERE linkedin_url IS NOT NULL AND substr(sales_nav_url, 1, ?) = ? LIMIT 1"
  );

  let imported = 0;
  let skipped = 0;
  db.transaction(() => {
    for (const p of profiles) {
      const leadKey = /^https:\/\/www\.linkedin\.com\/sales\/lead\/[^,]+,/.exec(p.salesNavUrl ?? "")?.[0];
      const known = leadKey ? findByLead.get(leadKey.length, leadKey) as { linkedin_url: string } | undefined : undefined;
      const url = known?.linkedin_url ?? p.linkedinUrl ?? p.salesNavUrl;
      insertTarget.run(
        randomUUID(), url, p.salesNavUrl,
        p.firstName, p.lastName, p.fullName,
        p.title, p.company, p.location, p.degree,
        p.objectUrn, p.summary, p.openLink ? 1 : 0,
        p.companyIndustry, p.companyLocation,
        p.tenureMonths, p.spotlightBadges
      );
      const target = findTarget.get(url) as { id: string };
      const result = insertLink.run(listId, target.id);
      if (result.changes > 0) imported++;
      else skipped++;
    }
  })();
  return { imported, skipped };
}

/** Updates how closely the list's stored leads are connected. Leads that are not in the list are counted, not added. */
export function saveBrowserSync(db: DatabaseType.Database, listId: string, read: BrowserImport): { updated: number; accepted: number; unknown: number } {
  const find = db.prepare(
    `SELECT t.id, t.degree, t.connected_at FROM targets t JOIN list_targets lt ON lt.target_id = t.id
     WHERE lt.list_id = ? AND substr(t.sales_nav_url, 1, ?) = ?`
  );
  const update = db.prepare("UPDATE targets SET degree = ?, connected_at = CASE WHEN ? THEN datetime('now') ELSE connected_at END WHERE id = ?");
  let updated = 0, accepted = 0, unknown = 0;
  db.transaction(() => {
    for (const { salesNavUrl, degree } of read.profiles) {
      const leadKey = salesNavUrl!.slice(0, salesNavUrl!.indexOf(",") + 1);
      const target = find.get(listId, leadKey.length, leadKey) as { id: string; degree: number | null; connected_at: string | null } | undefined;
      if (!target) { unknown++; continue; }
      if (degree === null) continue;
      const newlyConnected = degree === 1 && target.degree !== 1 && !target.connected_at;
      update.run(degree, newlyConnected ? 1 : 0, target.id);
      updated++;
      if (newlyConnected) accepted++;
    }
  })();
  return { updated, accepted, unknown };
}

/** Stores the leads and the import's own record together, including an import that stopped early. */
export function saveBrowserImport(db: DatabaseType.Database, listId: string, read: BrowserImport): { importId: string; imported: number; skipped: number } {
  const importId = randomUUID();
  return db.transaction(() => {
    const { imported, skipped } = insertProfiles(db, listId, read.profiles);
    db.prepare(
      `INSERT INTO list_imports (id, list_id, sales_nav_url, status, page, total_pages, count, total, imported, skipped, error, source, finished_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'browser', datetime('now'))`
    ).run(importId, listId, read.url, read.error ? "error" : "done", read.page, Math.ceil(read.total / 25), read.profiles.length, read.total, imported, skipped, read.error);
    db.prepare("UPDATE lists SET sales_nav_url = ? WHERE id = ?").run(read.url, listId);
    return { importId, imported, skipped };
  })();
}
