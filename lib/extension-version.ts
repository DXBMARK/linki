// What the version of the extension in this browser means. Two questions, kept apart: does it speak the same language as this
// Linki (protocol), and is it the newest one (version).

/** The message format between Linki and the extension. */
export const EXTENSION_PROTOCOL = 2;
/** Since December 2026 older versions can no longer tell whose LinkedIn is signed in, so every read of theirs fails. */
export const EXTENSION_MINIMUM = "1.4.2";

/** Below 0 when `a` is older than `b`, 0 when they are the same. Null when one of them is not a version: 1.10.0 is newer than 1.9.9. */
export function compareVersions(a: string, b: string): number | null {
  const parts = (text: string) => /^\d{1,5}(?:\.\d{1,5}){1,3}$/.test(text) ? text.split(".").map(Number) : null;
  const [one, two] = [parts(a), parts(b)];
  if (!one || !two) return null;
  for (let i = 0; i < 4; i++) { const difference = (one[i] ?? 0) - (two[i] ?? 0); if (difference) return Math.sign(difference); }
  return 0;
}
const olderThan = (a: string, b: string) => { const order = compareVersions(a, b); return order === null || order < 0; };

/** What the extension says about itself. `on`: whether the person has agreed to it. Versions before 1.4.1 do not say. */
export interface SeenExtension { version: string; protocol: unknown; on?: boolean }
/** Whether Linki can read with it at all. */
export const canRead = (seen: SeenExtension) => seen.protocol === EXTENSION_PROTOCOL && !olderThan(seen.version, EXTENSION_MINIMUM);

/** What this Linki hands out. */
export interface ExtensionRelease { latest: string; minimum: string; protocol: number; host: string | null; file: string; sha256: string }
export type ExtensionState = "looking" | "missing" | "disabled" | "current" | "available" | "required" | "incompatible" | "unchecked";

/** `seen`: undefined while asking, null when nothing answers. `release`: undefined while asking, null when it could not be asked. */
export function extensionState(seen: SeenExtension | null | undefined, release: ExtensionRelease | null | undefined): ExtensionState {
  if (seen === undefined) return "looking";
  if (seen === null) return "missing";
  if (compareVersions(seen.version, EXTENSION_MINIMUM) === null) return "incompatible";
  if (olderThan(seen.version, release?.minimum ?? EXTENSION_MINIMUM)) return "required";
  if (seen.protocol !== EXTENSION_PROTOCOL) return "incompatible";
  if (seen.on === false) return "disabled";
  if (release === undefined) return "looking";
  if (release === null) return "unchecked";
  return olderThan(seen.version, release.latest) ? "available" : "current";
}
