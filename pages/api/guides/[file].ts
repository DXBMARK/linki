import { open } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import type { NextApiRequest, NextApiResponse } from "next";
import { guideFile, guideRange } from "@/lib/guides";

export const config = { api: { responseLimit: false } };

/** A film or its picture, in parts. The sign-in check has already run in proxy.ts. */
export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET" && req.method !== "HEAD") { res.setHeader("Allow", ["GET", "HEAD"]); return res.status(405).end(); }
  const wanted = guideFile(req.query.file);
  const handle = wanted && await open(wanted.file, "r").catch(() => null);
  if (!wanted || !handle) return res.status(404).json({ error: "This film is not on this server." });
  try {
    const { size, mtimeMs } = await handle.stat();
    res.setHeader("Content-Type", wanted.type);
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Cache-Control", "private, no-cache");
    res.setHeader("ETag", `"${size}-${Math.trunc(mtimeMs)}"`);
    const whole = wanted.type === "image/jpeg";
    const part = whole ? { start: 0, end: size - 1 } : guideRange(req.headers.range, size);
    if (!part) { res.setHeader("Content-Range", `bytes */${size}`); return res.status(416).end(); }
    // Without a Range header the whole file is due: a shorter answer would look like a finished download.
    if (!whole && !req.headers.range) part.end = size - 1;
    res.statusCode = whole || !req.headers.range ? 200 : 206;
    if (res.statusCode === 206) res.setHeader("Content-Range", `bytes ${part.start}-${part.end}/${size}`);
    res.setHeader("Content-Length", part.end - part.start + 1);
    if (req.method === "HEAD") return res.end();
    await pipeline(handle.createReadStream({ ...part, autoClose: false }), res).catch(() => { /* the viewer went on or closed the page */ });
  } finally { await handle.close().catch(() => {}); }
}
