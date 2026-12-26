// What the campaign's table of people says about one person. The engine keeps short internal
// states ("skipped", "delay"); on their own they do not tell the reader that somebody answered,
// or that nobody can be written to without an address.

export interface ProspectState {
  state: string;
  step_type?: string | null;
  error_message?: string | null;
  has_email?: number | boolean | null;
}

/** Waiting for an email that cannot be sent: Linki holds no address, so this person is passed over when the turn comes. */
export function lacksAddress(p: ProspectState): boolean {
  return p.step_type === "email" && (p.state === "in_progress" || p.state === "pending") && (p.has_email === 0 || p.has_email === false);
}

export type ProspectTone = "warning" | "success" | null;

export function prospectStatus(p: ProspectState): { label: string; tone: ProspectTone } {
  const why = p.state === "skipped" ? p.error_message ?? "" : "";
  if (why === "Lead replied") return { label: "replied", tone: "success" };
  if (why.includes("bounced") || why.includes("domain invalid")) return { label: "email invalid", tone: "warning" };
  if (why === "No email address found" || lacksAddress(p)) return { label: "no email address", tone: "warning" };
  return { label: p.state.replace(/_/g, " "), tone: null };
}

/** The words for a step that has no name of its own, or null when the step's usual name is right. */
export function prospectStep(p: ProspectState): string | null {
  if (p.state === "skipped" && p.error_message === "Lead replied") return "Follow-ups stopped";
  if (p.step_type === "delay") return p.state === "in_progress" || p.state === "pending" ? "Waiting" : "—";
  return null;
}

/** SQL on run_profiles rp: the campaign stopped for this person because they answered. */
export const REPLIED = "EXISTS (SELECT 1 FROM run_profile_tracks rt_rp WHERE rt_rp.run_profile_id = rp.id AND rt_rp.error_message = 'Lead replied')";
