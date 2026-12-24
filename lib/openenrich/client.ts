import { lookup } from "node:dns/promises";
import http from "node:http";
import { BlockList, isIP } from "node:net";
import type { Company, Found } from "./evidence.ts";

// The private OpenEnrich gateway. Linki sends a company's domain and, for a person, first and last name.
// Paid providers and mailbox probes are always off: no address is contacted.

export interface OpenEnrich {
  company(domain: string): Promise<Company>;
  find(person: { first: string; last: string; domain: string }): Promise<Found | null>;
}
const MAX = 500_000;
const text = (value: unknown, max = 400) => typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined;
const cell = (value: string) => `"${value.replaceAll('"', '""')}"`;

export function readCompany(value: unknown, domain: string): Company {
  const v = value as Record<string, unknown> | null;
  if (!v || typeof v !== "object" || v.domain !== domain || !Array.isArray(v.mx)) throw new Error("company_answer_mismatch");
  return { domain, title: text(v.title), description: text(v.description), mx: v.mx.filter((x): x is string => typeof x === "string").slice(0, 12), catchAll: typeof v.catchAll === "boolean" ? v.catchAll : undefined, hasWebsite: v.hasWebsite === true };
}
/** The single row of an enrichment stream. Any missing, extra or paid row is refused. */
export function readFound(stream: string, domain: string): Found | null {
  const events = stream.split(/\r?\n\r?\n/).map(block => block.split(/\r?\n/).filter(line => line.startsWith("data:")).map(line => line.slice(5).trim()).join("\n")).filter(Boolean)
    .map(data => JSON.parse(data) as { type?: string; row?: Record<string, unknown> });
  const rows = events.filter(event => event.type === "progress").map(event => event.row);
  if (events.at(-1)?.type !== "done" || events.some(event => event.type === "error") || rows.length !== 1 || !rows[0]) throw new Error("incomplete_answer");
  const row = rows[0];
  if (row.domain !== domain) throw new Error("answer_for_another_company");
  if (row.cost !== undefined && row.cost !== null && row.cost !== 0) throw new Error("unexpected_cost");
  const email = text(row.email, 254)?.toLowerCase() ?? null;
  return { email, domain, verified: row.verified === true, source: text(row.source, 40) ?? null, method: text(row.method, 40) ?? null, pattern: text(row.pattern, 40) ?? null, cost: 0 };
}

const PRIVATE = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]] as const) PRIVATE.addSubnet(net, bits, "ipv4");
for (const [net, bits] of [["::", 127], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["64:ff9b::", 96]] as const) PRIVATE.addSubnet(net, bits, "ipv6");
export const privateAddress = (ip: string) => {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1] ?? ip;
  return !isIP(mapped) || PRIVATE.check(mapped, isIP(mapped) === 6 ? "ipv6" : "ipv4");
};
/** Refuses a domain that points into a private network, so that a website address cannot be used to reach internal services. */
export async function publicWebsite(domain: string): Promise<boolean> {
  // A name that does not exist is an answer. Anything else, such as a resolver that is down, is tried again later.
  const addresses = await lookup(domain, { all: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOTFOUND" || error.code === "ENODATA") return [];
    throw error;
  });
  return addresses.length > 0 && !addresses.some(a => privateAddress(a.address));
}

export type FinderAnswer = "up" | "down" | "unknown";
/** Hands the service an empty list of addresses, the smallest question its private entry accepts: it lets only the three working
 *  requests in, not the status page. Nobody is looked up. An answer that is not a clear yes or no is unknown. */
export function finderAnswers(options: { url: string; token: string; timeoutMs?: number }): Promise<FinderAnswer> {
  const base = new URL(options.url);
  return new Promise(resolve => {
    const request = http.request({
      hostname: base.hostname, port: base.port || 80, path: "/api/verify", method: "POST", signal: AbortSignal.timeout(options.timeoutMs ?? 3_000),
      headers: { Host: "native-openenrich.internal", Authorization: `Bearer ${options.token}`, "Content-Type": "application/json", "Content-Length": 2 },
    }, response => { response.resume(); const code = response.statusCode ?? 0; resolve(code === 200 ? "up" : code >= 500 ? "down" : "unknown"); });
    request.on("error", () => resolve("down"));
    request.end("{}");
  });
}

export function openEnrich(options: { url: string; token: string; timeoutMs?: number }): OpenEnrich {
  const base = new URL(options.url);
  const post = (path: string, body: object) => new Promise<string>((resolve, reject) => {
    const data = JSON.stringify(body);
    const request = http.request({
      hostname: base.hostname, port: base.port || 80, path, method: "POST", signal: AbortSignal.timeout(options.timeoutMs ?? 60_000),
      headers: { Host: "native-openenrich.internal", Authorization: `Bearer ${options.token}`, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) },
    }, response => {
      if (response.statusCode !== 200) { response.resume(); return reject(new Error(`http_${response.statusCode}`)); }
      let answer = "";
      response.setEncoding("utf8");
      response.on("data", part => { answer += part; if (answer.length > MAX) request.destroy(new Error("answer_too_large")); });
      response.on("end", () => resolve(answer));
      response.on("error", reject);
    });
    request.on("error", reject);
    request.end(data);
  });
  return {
    company: async domain => readCompany(JSON.parse(await post("/api/company", { domain })), domain),
    find: async ({ first, last, domain }) => readFound(await post("/api/enrich", { csv: `first_name,last_name,domain\n${[first, last, domain].map(cell).join(",")}`, smtp: false, maxCost: 0 }), domain),
  };
}
