/** The commit this server runs. Null when the deployment does not say. */
export function appRevision(): string | null {
  const value = process.env.APP_REVISION || process.env.NE009_SOURCE_SHA || "";
  return /^[0-9a-f]{40}$/.test(value) ? value : null;
}
