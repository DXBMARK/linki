import type { ActiveFilter } from "@/components/ui/FilterBar";

// The search and filters of the Contacts page, in one place, so that what is downloaded is what is on the screen.

export function buildFilterClause(filters: ActiveFilter[]): { sql: string; params: unknown[] } {
  const parts: string[] = [];
  const params: unknown[] = [];

  for (const f of filters) {
    // connection_status is derived — map to real columns
    if (f.field === "connection_status") {
      let expr: string;
      switch (f.value) {
        case "replied":
          expr = "t.last_replied_at IS NOT NULL";
          break;
        case "messaged":
          expr = "t.message_sent_at IS NOT NULL AND t.last_replied_at IS NULL";
          break;
        case "connected":
          expr = "t.degree = 1 AND t.message_sent_at IS NULL";
          break;
        case "request_sent":
          expr = "t.connection_requested_at IS NOT NULL AND (t.degree IS NULL OR t.degree != 1)";
          break;
        case "not_contacted":
        default:
          expr = "t.connection_requested_at IS NULL AND t.message_sent_at IS NULL";
      }
      if (f.op === "is_not") expr = `NOT (${expr})`;
      parts.push(expr);
      continue;
    }

    // Safe-list of allowed columns
    const ALLOWED: Record<string, string> = {
      seniority: "t.seniority",
      email_status: "t.email_status",
      degree: "t.degree",
      email: "t.email",
      apollo_enriched_at: "t.apollo_enriched_at",
      connection_requested_at: "t.connection_requested_at",
      connected_at: "t.connected_at",
      message_sent_at: "t.message_sent_at",
      last_replied_at: "t.last_replied_at",
      open_link: "t.open_link",
      email_domain_catchall: "t.email_domain_catchall",
      company_size: "t.company_size",
      tenure_months: "t.tenure_months",
      country: "t.country",
      company_industry: "t.company_industry",
      company: "t.company",
    };

    // The name in the request only picks an entry; what goes into the query is the text written above.
    const col = Object.entries(ALLOWED).find(([name]) => name === f.field)?.[1];
    if (!col) continue;

    switch (f.op) {
      case "is_set":
        parts.push(`${col} IS NOT NULL AND ${col} != ''`);
        break;
      case "is_not_set":
        parts.push(`(${col} IS NULL OR ${col} = '')`);
        break;
      case "is_true":
        parts.push(`${col} = 1`);
        break;
      case "is_false":
        parts.push(`(${col} = 0 OR ${col} IS NULL)`);
        break;
      case "is":
        parts.push(`LOWER(${col}) = LOWER(?)`);
        params.push(f.value ?? "");
        break;
      case "is_not":
        parts.push(`LOWER(${col}) != LOWER(?)`);
        params.push(f.value ?? "");
        break;
      case "contains":
        parts.push(`${col} LIKE ?`);
        params.push(`%${f.value ?? ""}%`);
        break;
      case "gt":
        parts.push(`CAST(${col} AS REAL) > ?`);
        params.push(Number(f.value ?? 0));
        break;
      case "lt":
        parts.push(`CAST(${col} AS REAL) < ?`);
        params.push(Number(f.value ?? 0));
        break;
    }
  }

  return { sql: parts.length > 0 ? " AND " + parts.join(" AND ") : "", params };
}

/** The search box of the Contacts page. */
export function searchClause(search: unknown): { sql: string; params: unknown[] } {
  if (typeof search !== "string" || !search.trim()) return { sql: "", params: [] };
  const like = `%${search.trim()}%`;
  return { sql: " AND (t.full_name LIKE ? OR t.company LIKE ? OR t.title LIKE ?)", params: [like, like, like] };
}
