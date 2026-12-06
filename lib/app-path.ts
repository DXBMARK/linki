// The Next config validates and inlines this deployment value at build time.
export const linkiBasePath = process.env.NEXT_PUBLIC_LINKI_BASE_PATH || "";
export const linkiAuthPath = linkiBasePath + "/api/auth";

export function linkiPath(path: `/${string}`): string {
  if (path.startsWith("//")) throw new Error("Expected a local Linki path");
  return linkiBasePath + path;
}

export function linkiFetch(path: `/api/${string}`, init?: RequestInit): Promise<Response> {
  return fetch(linkiPath(path), init);
}

// An informational UI hint only. The server independently checks all permissions.
export function managementOnlyUi(): boolean {
  return typeof document !== "undefined" && document.documentElement.dataset.linkiProfile === "internal-operator";
}
