import type { NextApiRequest } from "next";
import { getToken } from "next-auth/jwt";
import { linkiSessionTokenOptions } from "@/lib/linki-auth-path";

/** The signed-in operator's user ID. Null for service calls, which have no person behind them. */
export async function operatorId(req: NextApiRequest): Promise<string | null> {
  const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET, ...linkiSessionTokenOptions() }).catch(() => null);
  return typeof token?.sub === "string" && token.sub ? token.sub : null;
}
