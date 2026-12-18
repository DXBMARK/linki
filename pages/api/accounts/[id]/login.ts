import type { NextApiRequest, NextApiResponse } from "next";

// Legacy credential/cookie submission cannot establish provider authorization.
export const config = { api: { bodyParser: false } };
export default function handler(_req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  return res.status(410).json({ error: "Use official LinkedIn sign-in in Settings." });
}
