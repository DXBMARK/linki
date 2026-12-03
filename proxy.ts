import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { isAuthenticated } from "@/lib/auth";
import { getToken } from "next-auth/jwt";
import { deploymentProfile, evaluationApi, evaluationOwner, isEvaluationOwner } from "@/lib/internal-eval-policy";

// Routes that manage their own complete auth flow and must not be pre-empted by a
// generic 401 here — every one of them either issues/discovers credentials (not a
// resource to protect) or has its own response contract an upstream 401 would break.
//
//  - /api/auth/*                    NextAuth's own login/session/csrf machinery.
//  - /api/oauth/authorize           Manages its own getServerSession + redirect-to-/login;
//                                   a blanket 401 here would break that browser flow.
//  - /api/oauth/token, /register    Server-to-server OAuth token exchange / dynamic client
//                                   registration — no user session exists at this step.
//  - /api/oauth/metadata-*          RFC 8414/9728 discovery documents, fetched before any
//                                   auth exists by design.
//  - /api/mcp                       Verifies its own Bearer token (lib/premium.ts boundary —
//                                   this file can't import that ee-only check) and, on
//                                   failure, must reply with a WWW-Authenticate header
//                                   pointing at OAuth discovery (RFC 9728) so MCP clients
//                                   can bootstrap the auth flow. A generic 401 here would
//                                   swallow that header and break every MCP client's first
//                                   connection attempt.
const PUBLIC_API_PREFIXES = ["/api/auth/", "/api/oauth/", "/api/mcp"];

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (pathname !== "/api" && !pathname.startsWith("/api/")) return NextResponse.next();
  const profile = deploymentProfile(process.env.LINKI_DEPLOYMENT_PROFILE);
  if (profile === "invalid") return NextResponse.json({ error: "Deployment profile disabled" }, { status: 503 });
  if (profile === "data-only") {
    const secret = process.env.NEXTAUTH_SECRET;
    const owner = evaluationOwner(process.env.LINKI_EVALUATION_OWNER_ID, secret);
    if (!owner) return NextResponse.json({ error: "Evaluation profile is not configured" }, { status: 503 });
    const policy = evaluationApi(req.method, pathname);
    if (policy === "deny") return NextResponse.json({ error: "Disabled in data-only evaluation" }, { status: 403 });
    if (policy === "auth") return NextResponse.next();
    if (!req.headers.has("authorization")) {
      try {
        const jwt = await getToken({ req, secret });
        if (isEvaluationOwner(jwt?.sub, owner)) return NextResponse.next();
      } catch { /* Invalid or malformed sessions are denied. */ }
    }
    return NextResponse.json({ error: "Owner session required" }, { status: 401 });
  }
  if (PUBLIC_API_PREFIXES.some(p => pathname.startsWith(p))) return NextResponse.next();

  const authed = await isAuthenticated(req);
  if (!authed) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  return NextResponse.next();
}

export const config = {
  matcher: "/api/:path*",
};
