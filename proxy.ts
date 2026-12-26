import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { isAuthenticated } from "@/lib/auth";
import { blockedLinkedInOperation, blockedServerSession, LINKEDIN_DATA_ACCESS_REQUIRED, LINKEDIN_SERVER_OFF } from "@/lib/linkedin/access-policy";
import { refusedHere } from "@/lib/limits";
import { sessionIsCurrent } from "@/lib/session";
import { blockedInPilot, PILOT_REASON } from "@/lib/pilot";
import { getToken } from "next-auth/jwt";
import { linkiBasePath } from "@/lib/app-path";
import { linkiAuthOrigin, linkiLoginUrl, linkiSessionTokenOptions } from "@/lib/linki-auth-path";
import { deploymentProfile, evaluationApi, evaluationOwner, isEvaluationOwner, operatorApi, operatorPage } from "@/lib/internal-eval-policy";

// The NextAuth catch-all implements these public authentication flows. Public
// authentication endpoints do not imply public resource access.
const PUBLIC_AUTH = new Set(["/api/auth/providers", "/api/auth/session", "/api/auth/csrf",
  "/api/auth/signin", "/api/auth/signin/credentials", "/api/auth/callback/credentials",
  "/api/auth/signout", "/api/auth/error", "/api/auth/verify-request", "/api/auth/signup"]);
const COMMERCIAL_DISCOVERY = new Set(["/api/oauth/authorize", "/api/oauth/token", "/api/oauth/register",
  "/api/oauth/metadata-authorization-server", "/api/oauth/metadata-protected-resource", "/api/mcp",
  "/.well-known/oauth-authorization-server", "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-protected-resource/api/mcp"]);

function noStore(response: NextResponse): NextResponse {
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
function denied(status: number, error: string) {
  return noStore(NextResponse.json({error}, {status}));
}
function pagePath(path: string): string {
  // Next normally normalizes data requests to their page pathname. Protect
  // both forms so SSR JSON and direct navigation have the same boundary.
  const data = /^\/_next\/data\/[^/]+\/(.+)\.json$/.exec(path);
  return data ? (data[1] === "index" ? "/" : "/" + data[1]) : path;
}
async function browserSubject(req: NextRequest, secret: string): Promise<string | null> {
  if (req.headers.has("authorization")) return null;
  try {
    const token = await getToken({req, secret, ...linkiSessionTokenOptions()});
    return sessionIsCurrent(token) ? token!.sub! : null;
  } catch { return null; }
}
/** The browser itself says when another site started a request. Programs without a browser do not send this header. */
function fromAnotherSite(req: NextRequest): boolean {
  return !["GET", "HEAD", "OPTIONS"].includes(req.method) && ["cross-site", "same-site"].includes(req.headers.get("sec-fetch-site") ?? "");
}
export async function proxy(req: NextRequest) {
  // Next.js also finds a route by its decoded address. Every rule below reads the address as written, so an encoded one is refused.
  if (req.nextUrl.pathname.includes("%")) return denied(400, "Invalid address");
  const path = pagePath(req.nextUrl.pathname);
  const isApi = path === "/api" || path.startsWith("/api/");
  if (linkiBasePath && !linkiAuthOrigin()) return denied(503, "Linki auth URL is not configured");
  if (path === "/login") return noStore(NextResponse.next());
  const profile = deploymentProfile(process.env.LINKI_DEPLOYMENT_PROFILE);
  const secret = process.env.NEXTAUTH_SECRET;
  if (profile === "invalid" || !secret || secret.trim().length < 32) return denied(503, "Deployment profile is not configured");
  if (profile === "data-only" || profile === "internal-operator") {
    const management = profile === "internal-operator";
    const deniedReason = management ? "External or unsupported action disabled in internal operator mode" : "Disabled in data-only evaluation";
    const owner = evaluationOwner(process.env.LINKI_EVALUATION_OWNER_ID, secret);
    if (!owner) return denied(503, "Evaluation profile is not configured");
    if (isApi) {
      const policy = (management ? operatorApi : evaluationApi)(req.method, path);
      if (policy === "deny") return denied(403, deniedReason);
      if (policy === "auth") return noStore(NextResponse.next());
      if (isEvaluationOwner(await browserSubject(req, secret), owner)) return noStore(NextResponse.next());
      return denied(401, "Owner session required");
    }
    if (!isEvaluationOwner(await browserSubject(req, secret), owner)) {
      return noStore(NextResponse.redirect(linkiLoginUrl(req.url)));
    }
    if (management) return operatorPage(req.method, path) ? noStore(NextResponse.next()) : denied(403, deniedReason);
    if (!["GET","HEAD"].includes(req.method) ||
        !(path === "/" || /^\/(?:lists|contacts|companies)(?:\/[^/]+)?\/?$/.test(path))) {
      return denied(403, deniedReason);
    }
    return noStore(NextResponse.next());
  }
  if (PUBLIC_AUTH.has(path) || COMMERCIAL_DISCOVERY.has(path)) return noStore(NextResponse.next());
  if (isApi) {
    if (await isAuthenticated(req)) {
      if (fromAnotherSite(req)) return denied(403, "Requests from another site are not accepted");
      if (blockedLinkedInOperation(req.method, path)) return denied(403, LINKEDIN_DATA_ACCESS_REQUIRED);
      if (blockedInPilot(req.method, path)) return denied(403, PILOT_REASON);
      const refused = refusedHere(req.method, path);
      if (refused) return denied(403, refused);
      if (blockedServerSession(req.method, path)) return denied(403, LINKEDIN_SERVER_OFF);
      return noStore(NextResponse.next());
    }
    return denied(401, "Not authenticated");
  }
  if (!await browserSubject(req, secret)) return noStore(NextResponse.redirect(linkiLoginUrl(req.url)));
  return noStore(NextResponse.next());
}
export const config = {
  // Under a base path the second pattern does not cover the front page itself, so it is named.
  matcher: ["/", "/((?!_next/static|_next/image|assets/|logo_linki\\.ico|logo_linki\\.png|logo_linki\\.svg|deploy-with-opsily\\.svg|favicon\\.ico).*)"],
};
