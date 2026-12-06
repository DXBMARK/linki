import type { NextConfig } from "next";
import { existsSync } from "fs";
import { join } from "path";

// Open-core: the hosted MCP + its OAuth routes are a commercial (ee/) feature. When ee/
// is stripped (public build), those routes don't exist, so the well-known rewrites below
// must NOT be emitted — otherwise they'd point at 404s. Gate them on ee/ being present.
const hasEE = existsSync(join(__dirname, "ee"));

const basePath = process.env.LINKI_BASE_PATH ?? "";
if (basePath !== "" && basePath !== "/leadops/linki") {
  throw new Error("LINKI_BASE_PATH must be empty or /leadops/linki");
}

const nextConfig: NextConfig = {
  reactStrictMode: true,
  basePath,
  env: {
    NEXT_PUBLIC_LINKI_BASE_PATH: basePath,
    NEXT_PUBLIC_LINKI_INTERNAL_OPERATOR: process.env.LINKI_DEPLOYMENT_PROFILE === "internal-operator" ? "1" : "0",
  },
  serverExternalPackages: ["better-sqlite3", "playwright", "playwright-extra", "puppeteer-extra-plugin-stealth"],

  // OAuth discovery for the hosted MCP server must live at /.well-known/* (RFC 8414 / 9728).
  // Map those well-known paths to the pages-router API routes that serve the metadata.
  // Present only in the commercial build (see hasEE above).
  async rewrites() {
    if (!hasEE) return [];
    return [
      {
        source: "/.well-known/oauth-authorization-server",
        destination: "/api/oauth/metadata-authorization-server",
      },
      {
        source: "/.well-known/oauth-protected-resource",
        destination: "/api/oauth/metadata-protected-resource",
      },
      {
        // Clients probe the resource-scoped variant too.
        source: "/.well-known/oauth-protected-resource/api/mcp",
        destination: "/api/oauth/metadata-protected-resource",
      },
    ];
  },
};

export default nextConfig;
