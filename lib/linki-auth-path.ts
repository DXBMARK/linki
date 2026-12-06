import type { NextAuthOptions } from "next-auth";
import { linkiAuthPath, linkiBasePath, linkiPath } from "@/lib/app-path";

// Do not derive off-host redirects or cookie security from proxy/request headers.
export function linkiAuthOrigin(): string | null {
  if (!linkiBasePath) return null;
  try {
    const publicUrl = new URL(process.env.NEXTAUTH_URL ?? "");
    const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(publicUrl.hostname);
    if ((publicUrl.protocol !== "https:" && !(publicUrl.protocol === "http:" && loopback)) ||
        publicUrl.username || publicUrl.password || publicUrl.search || publicUrl.hash ||
        publicUrl.pathname !== linkiAuthPath) return null;
    return publicUrl.origin;
  } catch { return null; }
}

export function linkiCookieName(kind: string, origin = linkiAuthOrigin()): string {
  return (origin?.startsWith("https:") ? "__Secure-" : "") + "linki-auth." + kind;
}

export function linkiSessionTokenOptions() {
  return linkiBasePath ? { cookieName: linkiCookieName("session-token") } : {};
}

export function linkiScopedCookies(): NextAuthOptions["cookies"] {
  if (!linkiBasePath) return undefined;
  const secure = linkiAuthOrigin()?.startsWith("https:") ?? false;
  const base = { httpOnly: true, sameSite: "lax" as const, path: linkiBasePath, secure };
  const cookie = (kind: string, maxAge?: number) => ({
    name: linkiCookieName(kind),
    options: { ...base, ...(maxAge === undefined ? {} : { maxAge }) },
  });
  return {
    sessionToken: cookie("session-token"),
    csrfToken: cookie("csrf-token"),
    callbackUrl: cookie("callback-url"),
    state: cookie("state", 900),
    pkceCodeVerifier: cookie("pkce.code_verifier", 900),
    nonce: cookie("nonce"),
  };
}

export function linkiLoginUrl(reqUrl: string): URL {
  return new URL(linkiPath("/login"), linkiAuthOrigin() ?? reqUrl);
}

export function linkiSafeCallback(url: string): string {
  const origin = linkiAuthOrigin();
  if (!origin) throw new Error("Linki public auth URL is invalid");
  const fallback = origin + linkiPath("/");
  try {
    const target = new URL(url, origin);
    if (target.origin !== origin || target.username || target.password ||
        !(target.pathname === linkiBasePath || target.pathname.startsWith(linkiBasePath + "/"))) return fallback;
    return target.toString();
  } catch { return fallback; }
}
