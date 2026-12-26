import type DatabaseType from "better-sqlite3";
import { randomUUID } from "node:crypto";
import { linkNewContacts } from "../company-link.ts";
import type { ScrapedProfile } from "@/lib/linkedin/scraper";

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
  const created: string[] = [];
  db.transaction(() => {
    for (const p of profiles) {
      const leadKey = /^https:\/\/www\.linkedin\.com\/sales\/lead\/[^,]+,/.exec(p.salesNavUrl ?? "")?.[0];
      const known = leadKey ? findByLead.get(leadKey.length, leadKey) as { linkedin_url: string } | undefined : undefined;
      const url = known?.linkedin_url ?? p.linkedinUrl ?? p.salesNavUrl;
      const isNew = !findTarget.get(url);
      insertTarget.run(
        randomUUID(), url, p.salesNavUrl,
        p.firstName, p.lastName, p.fullName,
        p.title, p.company, p.location, p.degree,
        p.objectUrn, p.summary, p.openLink ? 1 : 0,
        p.companyIndustry, p.companyLocation,
        p.tenureMonths, p.spotlightBadges
      );
      const target = findTarget.get(url) as { id: string };
      if (isNew) created.push(target.id);
      const result = insertLink.run(listId, target.id);
      if (result.changes > 0) imported++;
      else skipped++;
    }
    linkNewContacts(db, created);
  })();
  return { imported, skipped };
}
