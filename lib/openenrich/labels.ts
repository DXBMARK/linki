import type { Outcome } from "./evidence.ts";
import type { EnrichmentItem } from "./jobs.ts";

/** One name for each outcome, used on the page and in both exports. */
export const OUTCOME_LABEL: Record<Outcome, string> = {
  verified: "Verified", candidate: "Candidate, not verified", catch_all: "Catch-all, not verified", unknown: "Unknown",
  not_found: "Not found", needs_review: "Needs review", failed: "Failed", excluded: "Excluded",
};
export const EXPORT_FIELDS = ["first_name", "last_name", "title", "company", "company_website", "result", "verified_email", "candidate_email", "explanation", "found_through", "mailbox_checked", "catch_all", "provider", "checked_at"] as const;

export function exportRows(items: EnrichmentItem[]): string[][] {
  return items.map(({ evidence: e, ...item }) => [
    item.first_name, item.last_name, item.title ?? "", item.company ?? "", item.domain, item.outcome ? OUTCOME_LABEL[item.outcome] : "Not finished",
    item.email ?? "", e && e.outcome !== "verified" ? e.candidate ?? "" : "", e?.note ?? "", e?.discovery?.method ?? "", "No",
    e ? { yes: "Yes", no: "No", not_checked: "Not checked" }[e.catch_all] : "", e?.provider ?? "", e?.checked_at ?? "",
  ]);
}
