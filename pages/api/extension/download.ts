import type { NextApiRequest, NextApiResponse } from "next";
import { extensionHost, packExtension } from "@/lib/extension-package";

/** The extension, made for the address of this Linki. The sign-in check has already run in proxy.ts. */
export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET" && req.method !== "HEAD") { res.setHeader("Allow", ["GET", "HEAD"]); return res.status(405).end(); }
  try {
    const { file, bytes, sha256 } = packExtension(extensionHost());
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${file}"`);
    res.setHeader("Content-Length", bytes.length);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Checksum-SHA256", sha256);
    res.setHeader("Cache-Control", "private, no-store");
    return req.method === "HEAD" ? res.end() : res.end(bytes);
  } catch (error) {
    console.error("[extension] could not be packed:", error instanceof Error ? error.message : error);
    return res.status(503).json({ error: "The extension is not on this server." });
  }
}
