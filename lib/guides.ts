// The video guides. Their words are here; the films lie next to the database and never in the code.
import path from "node:path";
import films from "@/lib/guide-films.json";

/** The folder of the films: <id>.mp4 and <id>.jpg. Beside the database, so an update of Linki does not touch it. */
export const guidesFolder = () => process.env.LINKI_GUIDES_DIR || path.join(path.dirname(process.env.LINKI_DB_PATH || path.join(process.cwd(), "linki.db")), "guides");

/** The file a request may read, or null. Only the known films, so no other path can be named. */
export function guideFile(name: unknown): { file: string; type: string } | null {
  const [, id, kind] = typeof name === "string" ? /^([A-Za-z0-9-]+)\.(mp4|jpg)$/.exec(name) ?? [] : [];
  return id && films.some(f => f.id === id) ? { file: path.join(guidesFolder(), `${id}.${kind}`), type: kind === "mp4" ? "video/mp4" : "image/jpeg" } : null;
}

/** One answer holds at most this much. A player asks for the next part by itself, and a paused one keeps no connection open. */
export const GUIDE_PART = 2 * 1024 * 1024;

/** The bytes to send for a Range header. Null: the header asks for something outside the file. */
export function guideRange(header: string | undefined, size: number): { start: number; end: number } | null {
  const [, from, to] = /^bytes=(\d*)-(\d*)$/.exec(header ?? "bytes=0-") ?? [];
  if (from === undefined || (from === "" && to === "")) return null;
  const start = from === "" ? Math.max(0, size - Number(to)) : Number(from), last = from !== "" && to !== "" ? Math.min(Number(to), size - 1) : size - 1;
  return start <= last ? { start, end: Math.min(last, start + GUIDE_PART - 1) } : null;
}
