import type { getDb } from "@/lib/db";
import { deploymentProfile } from "@/lib/internal-eval-policy";
export function operatorOnly(): boolean {
  return deploymentProfile(process.env.LINKI_DEPLOYMENT_PROFILE) === "internal-operator";
}
export function safeIds(values: unknown): values is string[] {
  return Array.isArray(values) && values.length > 0 && values.length <= 5000
    && values.every(v => typeof v === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(v));
}

export function signedReference(db: ReturnType<typeof getDb>, column: "list_id" | "target_id", ids: string[]): boolean {
  if (!operatorOnly() || !ids.length || !db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'authorized_reference_receipts'").get()) return false;
  const marks=ids.map(()=>"?").join(",");
  return !!db.prepare(`SELECT 1 FROM authorized_reference_receipts WHERE ${column} IN (${marks}) LIMIT 1`).get(...ids);
}
