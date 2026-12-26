import type { NextApiRequest, NextApiResponse } from "next";
import { extensionHost, packExtension, packedVersion } from "@/lib/extension-package";
import { EXTENSION_MINIMUM, EXTENSION_PROTOCOL, type ExtensionRelease } from "@/lib/extension-version";

/** Which extension belongs to this Linki. The sign-in check has already run in proxy.ts. */
export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") { res.setHeader("Allow", ["GET"]); return res.status(405).end(); }
  res.setHeader("Cache-Control", "private, no-store");
  try {
    const host = extensionHost(), { file, sha256 } = packExtension(host);
    const release: ExtensionRelease = { latest: packedVersion(), minimum: EXTENSION_MINIMUM, protocol: EXTENSION_PROTOCOL, host, file, sha256 };
    return res.json(release);
  } catch (error) {
    console.error("[extension] could not be packed:", error instanceof Error ? error.message : error);
    return res.status(503).json({ error: "The extension is not on this server." });
  }
}
