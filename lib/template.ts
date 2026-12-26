// {{variable}} substitution shared by the runner, the AI writer post-processing, and the
// workflow editor's email preview — one place defines which variables exist and how they resolve.

export interface TemplateContact {
  first_name?: string | null;
  last_name?: string | null;
  full_name?: string | null;
  company?: string | null;
  title?: string | null;
  location?: string | null;
  salutation?: string | null; // Mr / Ms / Dr / Herr / Frau …
}

// What /api/targets/[id] returns: its `company` is the linked company record, not the name an email uses.
export function contactForTemplate<T extends { company_name?: string | null; company?: unknown }>(record: T): Omit<T, "company"> & { company: string | null } {
  return { ...record, company: record.company_name ?? null };
}

export const TEMPLATE_VARIABLES = ["first_name", "last_name", "full_name", "salutation", "company", "title", "location"] as const;
export type TemplateVariable = (typeof TEMPLATE_VARIABLES)[number];

const VARIABLE = /\{\{\s*(\w+)\s*\}\}/g;
const named = (word: string) => word.toLowerCase() === "anrede" ? "salutation" : word.toLowerCase();

/** What stands between double brackets and is not a field of a contact. It would be sent as it is written. */
export function unknownVariables(...texts: (string | null | undefined)[]): string[] {
  const found = texts.flatMap(text => [...(text ?? "").matchAll(/\{\{([^{}]*)\}\}/g)].map(m => m[1].trim()));
  return [...new Set(found.filter(word => !(TEMPLATE_VARIABLES as readonly string[]).includes(named(word))))].map(word => `{{${word}}}`);
}
/** The sentence that goes with it, or null. */
export function variableProblem(...texts: (string | null | undefined)[]): string | null {
  const unknown = unknownVariables(...texts);
  return unknown.length ? `Linki does not know ${unknown.join(", ")}. Use ${TEMPLATE_VARIABLES.map(v => `{{${v}}}`).join(", ")}.` : null;
}

export function templateData(c: TemplateContact): Record<TemplateVariable, string> {
  const first = c.first_name ?? c.full_name?.split(" ")[0] ?? "";
  const last = c.last_name ?? c.full_name?.split(" ").slice(1).join(" ") ?? "";
  return {
    first_name: first,
    last_name: last,
    full_name: c.full_name ?? `${first} ${last}`.trim(),
    salutation: c.salutation ?? "",
    company: c.company ?? "",
    title: c.title ?? "",
    location: c.location ?? "",
  };
}

export function renderTemplate(body: string, c: TemplateContact): string {
  const data = templateData(c);
  return body
    .replace(VARIABLE, (m, k: string) => {
      const key = named(k) as TemplateVariable;
      return key in data ? data[key] : m;
    })
    .trim();
}
