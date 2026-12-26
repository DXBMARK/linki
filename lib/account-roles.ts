/** Both have full access. The administrator's record is also protected in the database (lib/accounts.ts). */
export type AccountRole = "admin" | "owner";
export const ROLE_LABELS: Record<AccountRole, string> = { admin: "Administrator", owner: "Owner" };
/** For an account made with a setup link. People keep a password for years, so it has to resist guessing. */
export const NEW_PASSWORD_LENGTH = 12;
