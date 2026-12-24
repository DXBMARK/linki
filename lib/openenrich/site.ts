import { lookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { privateAddress } from "./client.ts";
import { plain } from "./evidence.ts";

// Reads a few public pages of one company's website and says which address stands next to which name.
// It follows robots.txt, stays on the website, and gives up early. What it reads is kept in memory for half an hour and never
// stored: only the address and the page of the person who was asked for leave this file.

export const READER = "site-reader 2";
const MAX_BYTES = 1_000_000, PAGE_MS = 8_000, SITE_MS = 45_000, MAX_PAGES = 8, KEEP_MS = 30 * 60_000, KEEP_SITES = 50;
const AGENT = "Mozilla/5.0 (compatible; LinkiSiteReader/1.0)";
const HINT = /team|people|about|contact|staff|leader|management|founder|meet|press|media|our-|who-we/i;
const SHARED = new Set(["info", "contact", "contactus", "hello", "hi", "enquiries", "enquiry", "inquiries", "office", "mail", "sales", "lettings", "admin", "reception", "support", "team", "press", "media", "marketing", "property", "properties", "investments", "investors"]);

export interface Answer { url: string; html: string }
/** Fetches one page. Null for anything that is not a readable public page. */
export type Get = (url: string, onSite: ((host: string) => boolean) | null) => Promise<Answer | null>;

/** A connection is only made to a public address, checked at the moment of connecting. */
const publicOnly: typeof lookup = ((host: string, options: object, done: (error: Error | null, address?: unknown, family?: number) => void) => {
  lookup(host, { ...options, all: true }, (error, found) => {
    if (error) return done(error);
    if (!found.length || found.some(a => privateAddress(a.address))) return done(new Error("private_address"));
    if ((options as { all?: boolean }).all) return done(null, found);
    done(null, found[0].address, found[0].family);
  });
}) as never;

const once = (url: URL) => new Promise<{ status: number; location?: string; html: string | null }>((resolve, reject) => {
  const request = (url.protocol === "https:" ? https : http).request(url, { lookup: publicOnly, signal: AbortSignal.timeout(PAGE_MS), headers: { "User-Agent": AGENT, Accept: "text/html,text/plain;q=0.8" } }, response => {
    const status = response.statusCode ?? 0, type = response.headers["content-type"] ?? "";
    if (status !== 200 || !/^text\/(?:html|plain)/i.test(type)) { response.resume(); return resolve({ status, location: response.headers.location, html: null }); }
    const parts: Buffer[] = []; let size = 0;
    response.on("data", (part: Buffer) => { size += part.length; parts.push(part); if (size > MAX_BYTES) { request.destroy(); resolve({ status, html: Buffer.concat(parts).toString("utf8") }); } });
    response.on("end", () => resolve({ status, html: Buffer.concat(parts).toString("utf8") }));
    response.on("error", reject);
  });
  request.on("error", reject);
  request.end();
});
const usable = (url: URL) => (url.protocol === "https:" || url.protocol === "http:") && !url.port && !url.username && !isIP(url.hostname.replace(/^\[|\]$/g, "")) && url.hostname.includes(".");

/** Follows up to four redirects. Each step must be a public website and, when `onSite` is given, the same one. */
export const getPage: Get = async (address, onSite) => {
  let url = new URL(address);
  for (let step = 0; step < 5; step++) {
    if (!usable(url) || (onSite && !onSite(url.hostname))) return null;
    const answer = await once(url).catch(() => null);
    if (!answer) return null;
    if (answer.html !== null) return { url: url.href, html: answer.html };
    if (answer.status < 300 || answer.status > 399 || !answer.location || !URL.canParse(answer.location, url)) return null;
    url = new URL(answer.location, url);
  }
  return null;
};

// ─── From a page to text ─────────────────────────────────────────────────────

export interface Page { url: string; title: string; heading: string; site: string[]; people: { name: string; email: string; role: string | null }[]; blocks: string[]; links: { url: string; text: string }[] }
const BREAKS = new Set(["div", "p", "li", "ul", "ol", "tr", "td", "th", "h1", "h2", "h3", "h4", "h5", "h6", "section", "article", "br", "dt", "dd", "figure", "figcaption", "header", "footer", "main", "aside", "nav", "address", "table"]);
const SKIP = new Set(["style", "noscript", "svg", "template", "iframe", "object"]);
const ENTITY: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", copy: "©", reg: "®", middot: "·", rsquo: "’", lsquo: "‘" };
const decode = (text: string) => text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (all, name: string) => {
  if (name[0] !== "#") return ENTITY[name.toLowerCase()] ?? all;
  const code = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
  return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : all;
});
function attribute(tag: string, name: string): string | null {
  const at = tag.toLowerCase().replace(/\s/g, " ").indexOf(` ${name}=`);
  if (at < 0) return null;
  const from = at + name.length + 2, quote = tag[from];
  if (quote === '"' || quote === "'") { const to = tag.indexOf(quote, from + 1); return to < 0 ? null : decode(tag.slice(from + 1, to)); }
  return decode(tag.slice(from).split(/[\s>]/)[0]);
}
type Node = Record<string, unknown>;
const text = (value: unknown) => (typeof value === "string" ? value.trim().slice(0, 200) : "");
/** Organisations and people that a page describes for search engines. */
function described(json: string, page: Page) {
  let value: unknown;
  try { value = JSON.parse(json); } catch { return; }
  const open: unknown[] = [value];
  for (let i = 0; i < open.length && i < 2_000; i++) {
    const node = open[i];
    if (Array.isArray(node)) { open.push(...node.slice(0, 200)); continue; }
    if (!node || typeof node !== "object") continue;
    const n = node as Node, type = [n["@type"]].flat().map(String);
    if (type.includes("Person") && text(n.name) && text(n.email)) page.people.push({ name: text(n.name), email: text(n.email).replace(/^mailto:/i, "").toLowerCase(), role: text(n.jobTitle) || null });
    else if (text(n.name) && type.some(t => /Organi[sz]ation|Business|Agent|Corporation|WebSite/.test(t))) page.site.push(text(n.name));
    open.push(...Object.values(n).filter(v => v && typeof v === "object"));
  }
}
/** Reads the markup in one pass, without running anything. A mailto link counts as its address. */
export function parsePage(url: string, html: string): Page {
  const page: Page = { url, title: "", heading: "", site: [], people: [], blocks: [], links: [] };
  let block = "", link: { url: string; text: string } | null = null, inside = "", at = 0;
  const flush = () => { const line = decode(block).replace(/\s+/g, " ").trim(); if (line && page.blocks.length < 6_000) page.blocks.push(line.slice(0, 2_000)); block = ""; };
  const lower = html.toLowerCase();
  while (at < html.length) {
    const open = html.indexOf("<", at), words = html.slice(at, open < 0 ? html.length : open);
    if (inside === "title") page.title += words; else { block += words; if (link) link.text += words; if (inside === "h1") page.heading += words; }
    if (open < 0) break;
    if (html.startsWith("<!--", open)) { const end = html.indexOf("-->", open + 4); at = end < 0 ? html.length : end + 3; continue; }
    let end = open + 1, quote = "";
    for (; end < html.length; end++) { const c = html[end]; if (quote) { if (c === quote) quote = ""; } else if (c === '"' || c === "'") quote = c; else if (c === ">") break; }
    const tag = html.slice(open + 1, end), closing = tag[0] === "/", name = /^\/?([a-z][a-z0-9]*)/i.exec(tag)?.[1].toLowerCase() ?? "";
    at = end + 1;
    if (!closing && (name === "script" || SKIP.has(name))) {
      const close = lower.indexOf(`</${name}`, at);
      if (name === "script" && /ld\+json/i.test(tag)) described(html.slice(at, close < 0 ? html.length : close), page);
      const after = close < 0 ? -1 : html.indexOf(">", close); at = after < 0 ? html.length : after + 1; continue;
    }
    if (name === "title") { if (!page.title || closing) inside = closing ? "" : "title"; continue; }
    if (name === "meta" && /site_name/i.test(attribute(tag, "property") ?? "")) { const value = text(attribute(tag, "content")); if (value) page.site.push(value); }
    if (name === "h1") inside = closing ? "" : "h1";
    if (name === "a") {
      if (link) { if (page.links.length < 800) page.links.push({ url: link.url, text: decode(link.text).replace(/\s+/g, " ").trim().slice(0, 120) }); link = null; }
      const href = closing ? null : attribute(tag, "href")?.trim();
      if (href && /^mailto:/i.test(href)) { let to = href.slice(7).split("?")[0]; try { to = decodeURIComponent(to); } catch { /* kept as written */ } block += ` ${to} `; }
      else if (href && URL.canParse(href, url)) link = { url: new URL(href, url).href, text: "" };
    }
    if (BREAKS.has(name)) { flush(); if (link) link.text += " "; }
    else if (!closing && (name === "span" || name === "img")) { block += " "; if (link) link.text += " "; }
  }
  flush();
  page.title = decode(page.title).replace(/\s+/g, " ").trim().slice(0, 300); page.heading = decode(page.heading).replace(/\s+/g, " ").trim().slice(0, 300);
  return page;
}

// ─── The website ─────────────────────────────────────────────────────────────

export interface Reading { domain: string; pages: Page[]; requests: number; cached: boolean; read_at: string }
export interface SiteReader { home(domain: string): Promise<{ page: Page; domain: string } | null>; read(domain: string, lastName?: string): Promise<Reading> }

const host = (url: string) => new URL(url).hostname.toLowerCase().replace(/^www\./, "");
export interface Rule { open: boolean; path: string }
/** What robots.txt says to everybody. */
export function robotRules(robots: string): Rule[] {
  const rules: Rule[] = []; let everybody = false, naming = false;
  if (/<html/i.test(robots.slice(0, 500))) return rules;
  for (const raw of robots.split("\n").slice(0, 2_000)) {
    const line = raw.split("#")[0], at = line.indexOf(":");
    if (at < 0) continue;
    const field = line.slice(0, at).trim().toLowerCase(), value = line.slice(at + 1).trim();
    if (field === "user-agent") { everybody = (naming && everybody) || value === "*"; naming = true; }
    else { naming = false; if (everybody && value && (field === "disallow" || field === "allow")) rules.push({ open: field === "allow", path: value.slice(0, 500) }); }
  }
  return rules;
}
/** "*" stands for anything and "$" at the end for the end of the address. Otherwise a rule covers whatever starts with it. */
function covers(rule: string, path: string): boolean {
  const ends = rule.endsWith("$"), parts = (ends ? rule.slice(0, -1) : rule).split("*"), last = parts.length - 1;
  if (!path.startsWith(parts[0])) return false;
  let at = parts[0].length;
  for (const part of parts.slice(1, ends ? -1 : undefined)) { const found = path.indexOf(part, at); if (found < 0) return false; at = found + part.length; }
  return !ends || (last === 0 ? path.length === at : path.length - parts[last].length >= at && path.endsWith(parts[last]));
}
/** The longest rule that covers an address decides, and between two of the same length the one that opens it. */
export function mayRead(rules: Rule[], path: string): boolean {
  const [first] = rules.filter(r => covers(r.path, path)).sort((a, b) => b.path.length - a.path.length || Number(b.open) - Number(a.open));
  return first?.open ?? true;
}

export function siteReader(get: Get = getPage, now: () => number = Date.now): SiteReader {
  const kept = new Map<string, { at: number; reading: Reading }>();
  const front = async (domain: string, onSite: ((h: string) => boolean) | null) => (await get(`https://${domain}/`, onSite)) ?? (await get(`https://www.${domain}/`, onSite)) ?? get(`http://${domain}/`, onSite);
  return {
    /** The front page of a name that may lead elsewhere, with the website it ends on. */
    async home(domain) {
      const robots = await get(`https://${domain}/robots.txt`, null);
      if (robots && !mayRead(robotRules(robots.html), "/")) return null;
      const answer = await front(domain, null);
      return answer && { page: parsePage(answer.url, answer.html), domain: host(answer.url) };
    },
    async read(domain, lastName) {
      const known = kept.get(domain), wanted = lastName ? plain(lastName).replace(/[^a-z]/g, "") : "";
      const own = (l: { url: string; text: string }) => wanted.length > 2 && plain(`${decodeURI_(new URL(l.url).pathname)} ${l.text}`).split(/[^a-z]+/).includes(wanted);
      if (known && now() - known.at < KEEP_MS && !known.reading.pages.some(p => p.links.some(l => own(l) && !known.reading.pages.some(q => q.url === l.url)))) return { ...known.reading, requests: 0, cached: true };
      const began = now(), onSite = (h: string) => h === domain || h.endsWith("." + domain), pages: Page[] = [];
      let requests = 0;
      const ask: typeof get = (url, rule) => { requests++; return get(url, rule); };
      const robots = await ask(`https://${domain}/robots.txt`, onSite), rules = robots ? robotRules(robots.html) : [];
      const allowed = (url: string) => { const { pathname, search, hostname } = new URL(url); return onSite(hostname) && mayRead(rules, pathname + search) && !/\.(?:pdf|jpe?g|png|webp|gif|zip|docx?|mp4)$/i.test(pathname); };
      const answer = allowed(`https://${domain}/`) ? (requests++, await front(domain, onSite)) : null, seen = new Set<string>();
      const add = (page: Answer) => { seen.add(page.url); pages.push(parsePage(page.url, page.html)); };
      if (answer) add(answer);
      while (answer && pages.length < MAX_PAGES && now() - began < SITE_MS) {
        const open = pages.flatMap(p => p.links).map(l => ({ ...l, url: l.url.split("#")[0] })).filter(l => !seen.has(l.url) && allowed(l.url));
        const next = open.find(own) ?? open.find(l => /team|people|staff|meet/i.test(new URL(l.url).pathname)) ?? open.find(l => HINT.test(new URL(l.url).pathname));
        if (!next) break;
        seen.add(next.url);
        const page = await ask(next.url, onSite);
        if (page && !pages.some(p => p.url === page.url)) add(page);
      }
      const reading: Reading = { domain, pages, requests, cached: false, read_at: new Date(now()).toISOString() };
      kept.delete(domain); kept.set(domain, { at: now(), reading });
      if (kept.size > KEEP_SITES) kept.delete(kept.keys().next().value!);
      return reading;
    },
  };
}
const decodeURI_ = (path: string) => { try { return decodeURIComponent(path); } catch { return path; } };

// ─── Whose address is it ─────────────────────────────────────────────────────

const LOCAL = /^[a-z0-9][a-z0-9._%+'-]{0,63}$/, HOST = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/;
/** The address written in a word, or null. */
function addressIn(word: string): string | null {
  const parts = word.toLowerCase().replace(/^mailto:/, "").replace(/^[^a-z0-9]+|[^a-z]+$/g, "").split("@");
  return parts.length === 2 && word.length <= 300 && LOCAL.test(parts[0]) && parts[1].length <= 253 && HOST.test(parts[1]) ? parts.join("@") : null;
}
const nameWords = (value: string) => plain(value).split(/[^\p{L}]+/u).filter(Boolean);
/** Position of "First … Last" in a list of words, with at most two words between. */
export function nameAt(words: string[], name: { first: string; last: string }): number {
  const [first] = nameWords(name.first), last = nameWords(name.last).at(-1);
  if (!first || !last) return -1;
  return words.findIndex((word, i) => word === first && words.slice(i + 1, i + 4).includes(last));
}

export interface Seen { email: string; url: string; via: "beside_name" | "own_page" | "structured_data" | null; role: string | null }
export interface Findings { seen: Seen[]; named_on: string | null; mailbox: string | null }
/** The company's addresses on these pages, and whether the page itself shows that one belongs to this person. */
export function findPerson(reading: Reading, name: { first: string; last: string }): Findings {
  const seen: Seen[] = [], ours = (email: string) => { const h = email.split("@")[1]; return h === reading.domain || h.endsWith("." + reading.domain); };
  const shared = (email: string) => SHARED.has(email.split("@")[0].replace(/[^a-z]/g, ""));
  let named: string | null = null, mailbox: string | null = null;
  for (const page of reading.pages) {
    for (const p of page.people) if (ours(p.email) && nameAt(nameWords(p.name), name) >= 0) seen.push({ email: p.email, url: page.url, via: "structured_data", role: p.role });
    const tokens = page.blocks.flatMap(block => block.split(/[\s<>()[\]{}"“”,;|]+/).filter(Boolean));
    const found = tokens.flatMap((token, at) => { const email = token.includes("@") ? addressIn(token) : null; return email && ours(email) ? [{ email, at }] : []; });
    if (nameAt(tokens.flatMap(nameWords), name) >= 0) named ??= page.url;
    mailbox ??= found.find(f => shared(f.email))?.email ?? null;
    const personal = [...new Set(found.filter(f => !shared(f.email)).map(f => f.email))], own = nameAt(nameWords(`${page.heading} | ${page.title}`), name) >= 0;
    let from = 0;
    for (const { email, at } of found) {
      // Between the previous address and this one, and at most 60 words back: a list of people reads name, role, address.
      const before = tokens.slice(Math.max(from, at - 60), at); from = at + 1;
      if (shared(email)) continue;
      const last = nameWords(name.last).at(-1) ?? "", words = before.flatMap(nameWords);
      let here = nameAt(words, name);
      // A relative listed after this person, before the address: it may be theirs.
      const first = nameWords(name.first)[0], next = here < 0 ? -1 : words.indexOf(last, words.indexOf(last, here) + 1);
      if (next > 0 && !words.slice(next - 3, next).includes(first)) here = -1;
      const tail = here < 0 ? [] : before.slice(before.findLastIndex(t => nameWords(t).includes(last)) + 1);
      seen.push({ email, url: page.url, via: here >= 0 ? "beside_name" : own && personal.length === 1 ? "own_page" : null, role: tail.length > 0 && tail.length <= 9 && !tail.some(t => /\d|@/.test(t)) ? tail.join(" ").slice(0, 120) : null });
    }
  }
  return { seen, named_on: named, mailbox };
}
