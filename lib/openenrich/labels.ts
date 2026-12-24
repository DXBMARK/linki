import type { Attribution, Deliverability, Detail, Discovery, Outcome } from "./evidence.ts";
import type { EnrichmentItem } from "./jobs.ts";

/** One name for each outcome, used on the page and in both exports. */
export const OUTCOME_LABEL: Record<Outcome, string> = {
  verified: "Confirmed", candidate: "Candidate", catch_all: "Candidate", unknown: "Needs review",
  not_found: "No address found", needs_review: "Needs review", failed: "Failed", excluded: "Excluded",
};
export const DISCOVERY_LABEL: Record<Discovery, string> = { published: "Published on the company website", provider: "From a data provider", pattern: "Guess from the usual pattern" };
export const ATTRIBUTION_LABEL: Record<Attribution, string> = { strong: "The website shows it is theirs", ambiguous: "The name fits, nothing shows it is theirs", absent: "Not tied to this person" };
export const DELIVERABILITY_LABEL: Record<Deliverability, string> = { unchecked: "Mailbox not checked", accepted: "Mail server accepts it", catch_all: "Mail server accepts every address", rejected: "Mail server refuses it", unknown: "No mail server seen" };

export interface Tally { checked: number; confirmed: number; candidates: number; review: number; none: number }
/** Every checked person is counted once: the four results add up to `checked`. */
export function tally(items: Pick<EnrichmentItem, "outcome">[]): Tally {
  const n: Tally = { checked: 0, confirmed: 0, candidates: 0, review: 0, none: 0 };
  for (const { outcome } of items) {
    if (!outcome) continue;
    n.checked++;
    n[outcome === "verified" ? "confirmed" : outcome === "candidate" || outcome === "catch_all" ? "candidates" : outcome === "not_found" || outcome === "excluded" ? "none" : "review"]++;
  }
  return n;
}

export const EXPORT_FIELDS = ["first_name", "last_name", "title", "company", "company_website", "result", "confirmed_email", "candidate_email", "explanation",
  "how_found", "whose_it_is", "delivery", "evidence_page", "evidence_seen_at", "website_found_by", "company_mailbox", "provider", "rules_version", "checked_at"] as const;

export function exportRows(items: EnrichmentItem[]): string[][] {
  return items.map(({ evidence: e, ...item }) => {
    const d: Partial<Detail> = e?.detail ?? {};
    return [
      item.first_name, item.last_name, item.title ?? "", item.company ?? "", item.domain, item.outcome ? OUTCOME_LABEL[item.outcome] : "Not finished",
      item.email ?? "", e && e.outcome !== "verified" ? e.candidate ?? "" : "", e?.note ?? "",
      d.discovery ? DISCOVERY_LABEL[d.discovery] : e?.discovery?.method ?? "", e?.candidate && d.attribution ? ATTRIBUTION_LABEL[d.attribution] : "", e?.candidate && d.deliverability ? DELIVERABILITY_LABEL[d.deliverability] : "",
      d.proof?.url ?? d.published_on ?? "", d.proof?.seen_at ?? "", d.website ? (d.website.found_by === "linki" ? "Linki" : "Operator") : "", d.company_mailbox ?? "",
      e?.provider ?? "", d.versions ? String(d.versions.rules) : e ? "1" : "", e?.checked_at ?? "",
    ];
  });
}
