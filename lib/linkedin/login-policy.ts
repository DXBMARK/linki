import { z } from "zod";

export type TrustedLoginPage = "authenticated" | "checkpoint" | "other" | "untrusted";

// Classify only the actual HTTPS origin and pathname, never arbitrary URL text.
export function trustedLoginPage(input: string | URL): TrustedLoginPage {
  try {
    const url = new URL(input);
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
        !["www.linkedin.com", "linkedin.com"].includes(url.hostname)) return "untrusted";
    const p = url.pathname;
    if (p === "/feed" || p.startsWith("/feed/") || p === "/sales" || p.startsWith("/sales/")) return "authenticated";
    if (p === "/checkpoint" || p.startsWith("/checkpoint/")) return "checkpoint";
    return "other";
  } catch { return "untrusted"; }
}

const accountLoginAction = z.discriminatedUnion("step", [
  z.object({
    step: z.literal("start"),
    email: z.string().trim().email().max(254),
    password: z.string().min(1).max(1024),
  }).strict(),
  z.object({
    step: z.literal("verify"),
    code: z.string().trim().regex(/^[A-Za-z0-9-]{1,128}$/),
  }).strict(),
  z.object({ step: z.literal("await") }).strict(),
]);
export type AccountLoginAction = z.infer<typeof accountLoginAction>;
export function parseAccountLoginAction(input: unknown): AccountLoginAction | null {
  const result = accountLoginAction.safeParse(input);
  return result.success ? result.data : null;
}
export function isStoredAccountEmail(provided: string, stored: string): boolean {
  return provided.trim().toLowerCase() === stored.trim().toLowerCase();
}
