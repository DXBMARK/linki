import { readdirSync } from "node:fs";
import type { NextApiRequest, NextApiResponse } from "next";
import { guideFile, guidesFolder } from "@/lib/guides";

/** Which films this server has. */
export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") { res.setHeader("Allow", ["GET"]); return res.status(405).end(); }
  res.setHeader("Cache-Control", "private, no-store");
  let names: string[] = [];
  try { names = readdirSync(guidesFolder()); } catch { /* no folder yet: no films */ }
  return res.json({ available: names.filter(n => n.endsWith(".mp4") && guideFile(n)).map(n => n.slice(0, -4)).sort() });
}
