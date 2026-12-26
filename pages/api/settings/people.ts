import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { operatorId } from "@/lib/operator";
import type { AccountRole } from "@/lib/account-roles";

export interface Person { email: string; role: AccountRole; created_at: string; you: boolean }

/** Everyone who can sign in, so that no account is a surprise. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") { res.setHeader("Allow", ["GET"]); return res.status(405).end(); }
  res.setHeader("Cache-Control", "private, no-store");
  const me = await operatorId(req);
  const people = getDb().prepare("SELECT id, email, role, created_at FROM users ORDER BY created_at, email").all() as (Omit<Person, "you"> & { id: string })[];
  return res.json({ people: people.map(({ id, ...person }) => ({ ...person, you: id === me })) });
}
