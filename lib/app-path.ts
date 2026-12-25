// The Next config validates and inlines this deployment value at build time.
export const linkiBasePath = process.env.NEXT_PUBLIC_LINKI_BASE_PATH || "";
export const linkiAuthPath = linkiBasePath + "/api/auth";

const SESSION_EXPIRED = "Your session has expired. Sign in again, then repeat this step.";

export function linkiPath(path: `/${string}`): string {
  if (path.startsWith("//")) throw new Error("Expected a local Linki path");
  return linkiBasePath + path;
}

const refusal = (status: number, error: string) => Response.json({ error, message: error }, { status });

/**
 * A change that did not reach Linki, or that something else answered, comes back as a refusal with words the page can
 * show. So no page can mistake it for success or wait for it for ever. Reading keeps the browser's own errors.
 */
export async function linkiFetch(path: `/api/${string}`, init?: RequestInit): Promise<Response> {
  // Without a filter a query is empty, and an address that ends in "?" is another address to some proxies.
  const asked = fetch(linkiPath(path.replace(/\?$/, "") as typeof path), init);
  if (["GET", "HEAD"].includes((init?.method ?? "GET").toUpperCase())) return asked;
  let res: Response;
  try { res = await asked; }
  catch (error) {
    if (init?.signal?.aborted) throw error;
    return refusal(503, "Linki could not be reached. Check the connection, then try again.");
  }
  const type = res.headers.get("content-type") ?? "";
  // A sign-in page instead of an answer: the session, or the gate in front of Linki, has expired.
  if (res.ok && (res.redirected || type.includes("text/html"))) return refusal(401, SESSION_EXPIRED);
  if (res.status === 401 && (await res.clone().json().catch(() => null))?.error === "Not authenticated") return refusal(401, SESSION_EXPIRED);
  if (!res.ok && !type.includes("json")) return refusal(res.status, `Linki did not give a usable answer (${res.status}). Try again in a moment.`);
  return res;
}

// An informational UI hint only. The server independently checks all permissions.
export function managementOnlyUi(): boolean {
  return process.env.NEXT_PUBLIC_LINKI_INTERNAL_OPERATOR === "1";
}
