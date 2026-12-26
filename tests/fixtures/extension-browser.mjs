// Opens Chromium with the Linki browser extension. A local server plays LinkedIn with invented
// leads, and every host name resolves to it, so no real site is ever contacted.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { fullExtension } from "./extension-files.mjs";

const tls = mkdtempSync(join(tmpdir(), "linki-extension-tls-"));
execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(tls, "key"), "-out", join(tls, "crt"), "-days", "1", "-subj", "/CN=fixture"], { stdio: "ignore" });
const [key, cert] = [readFileSync(join(tls, "key")), readFileSync(join(tls, "crt"))];
rmSync(tls, { recursive: true });
export const ORIGIN = "https://openenrich-staging.dxbmark.com";
const LINKI = "https://openenrich-staging.dxbmark.com/leadops/linki/lists/fixture";
export const LIST = "https://www.linkedin.com/sales/lists/people/7000000000000000001";
const html = body => `<!doctype html><meta charset="utf-8"><title>Fixture</title>${body}`;

// Rows are drawn empty and filled in once scrolled to, as the live list does.
const fillRows = `const io = new IntersectionObserver(seen => { for (const { isIntersecting, target: td } of seen) {
  if (!isIntersecting) continue;
  io.unobserve(td);
  const n = td.dataset.n, [, company, place] = td.parentElement.cells;
  td.querySelector("a").textContent = "Lead " + n;
  td.insertAdjacentHTML("beforeend", "<div>" + document.querySelector("table").title + "</div><div>Saved Badge</div><div>Director " + n + "</div>");
  company.innerHTML = n % 2 ? "<div>Company " + n + "</div><div>Save</div>" : "Add Account";
  place.textContent = "London, England";
} });
document.querySelectorAll("td[data-n]").forEach(td => io.observe(td));`;
const listPage = (page, total, degree) => {
  const count = Math.max(0, Math.min(25, total - (page - 1) * 25));
  const rows = Array.from({ length: count }, (_, i) => {
    const n = (page - 1) * 25 + i + 1;
    return `<tr style="height:200px"><td data-n="${n}"><a href="/sales/lead/ACwAAFIXTURE${n},NAME_SEARCH,tok${n}?_ntb=x"></a></td><td></td><td></td></tr>`;
  });
  return html(`<button><b>${total}</b><div>Total results</div></button><table title="${degree}">${rows.join("")}</table><script>${fillRows}</script>`);
};
const forward = (path, ms) => html(`<main>Fixture</main><script>setTimeout(() => location.replace("${path}"), ${ms})</script>`);

const counters = {
  "/mynetwork/invite-connect/connections/": "<h1>2,315 connections</h1>",
  "/mynetwork/invitation-manager/sent/": "<button>People 8</button>",
  "/analytics/profile-views/": "<div><p>197</p><p>Profile viewers</p></div><button>Past 90 days</button>",
};
export const STATS = { connections: 2315, pending: 8, profile_views: 197 };

/** appPort: a running Linki that answers for the Linki host instead of the empty fixture page. */
/** agree: whether the person turns the extension on after it is installed. asks: whether its own page is expected to open, as it does when
 * nobody has agreed yet. */
/** profileDir: a browser profile to come back to; without it each browser starts fresh. extension: the unpacked folder, by default the package this Linki hands out; false: none. */
/** worker: whether it has a background part. linkiAnswer: [status, JSON] for each path of the Linki host. */
/** ownPage: what /in/me/ does. "moves" to the profile's address, "stays" and shows the owner's edit link, "silent" stays without one. */
/** profile: who is signed in, asked on every look. onList: called for each list page; "signed-out" ends the session there. */
export async function browserWith({ total, signIn = "ready", appPort, profile = () => "meridian-owner", degree = () => "2nd", onList = () => {}, counter = path => counters[path], agree = true, asks = agree, extension, profileDir = "", args = [], worker = extension !== false, linkiAnswer, ownPage = "moves" }) {
  extension ??= fullExtension(new URL(ORIGIN).host);
  let signedIn = signIn === "ready";
  const answer = url => {
    if (url.hostname === new URL(LINKI).hostname) return html("<h1>Linki fixture</h1>");
    if (url.hostname !== "www.linkedin.com") return html("<h1>Another site</h1>");
    if (url.pathname.startsWith("/sales/lists/people/")) {
      if (onList(Number(url.searchParams.get("page") ?? 1)) === "signed-out") return html("<script>location.replace('/login?again')</script>");
      return signedIn ? listPage(Number(url.searchParams.get("page") ?? 1), typeof total === "function" ? total() : total, degree()) : forward("/sales/login", 0);
    }
    if (url.pathname === "/in/me/" && signedIn && ownPage !== "moves") return html(`<main><a href="/in/somebody-else/">Somebody else</a><a href="/in/somebody-else/overlay/contact-info/">Contact</a></main><script>setTimeout(() => { if (${ownPage === "stays"}) document.querySelector("main").insertAdjacentHTML("beforeend", '<a href="/in/${profile()}/edit/intro/">Edit</a>'); }, 1500)</script>`);
    if (url.pathname === "/in/me/") return signedIn ? forward(`/in/${profile()}/`, 300) : forward("/login", 0);
    if (url.pathname === "/login") { signedIn = true; return forward("/feed/", 3000); }
    if (url.pathname.startsWith("/in/")) return html("<h1>Profile</h1>");
    if (url.pathname in counters) return html(`<main></main><template>${counter(url.pathname)}</template><script>setTimeout(() => document.querySelector("main").append(document.querySelector("template").content), 500)</script>`);
    // Signing in lands on the feed, so the extension has to open the list again itself.
    if (url.pathname === "/sales/login") { signedIn = true; return forward("/feed/", 3000); }
    return url.pathname === "/feed/" ? html("<main>Feed</main>") : null;
  };
  const server = createServer({ key, cert }, (req, res) => {
    if (appPort && req.headers.host === new URL(ORIGIN).host) {
      const upstream = request({ host: "127.0.0.1", port: appPort, path: req.url, method: req.method, headers: req.headers }, from => { res.writeHead(from.statusCode, from.headers); from.pipe(res); });
      upstream.on("error", () => res.destroy());
      return void req.pipe(upstream);
    }
    const own = linkiAnswer && req.headers.host === new URL(ORIGIN).host && linkiAnswer(req.url);
    if (own) return void res.writeHead(own[0], { "content-type": "application/json" }).end(JSON.stringify(own[1]));
    const page = answer(new URL(req.url, `https://${req.headers.host}`));
    res.writeHead(page ? 200 : 404, { "content-type": "text/html" }).end(page ?? "");
  });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  const context = await chromium.launchPersistentContext(profileDir, {
    headless: true, ignoreHTTPSErrors: true, viewport: { width: 1200, height: 800 },
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : { channel: "chromium" }),
    args: [...(extension ? [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`] : []), ...args, "--ignore-certificate-errors", `--host-resolver-rules=MAP * 127.0.0.1:${server.address().port}`],
  });
  context.on("close", () => server.close());
  if (!worker) { const linki = await context.newPage(); if (!appPort) await linki.goto(LINKI); return { context, linki }; }
  if (!context.serviceWorkers().length) await context.waitForEvent("serviceworker");
  const welcomeUrl = new URL("/welcome.html", context.serviceWorkers()[0].url()).href;
  const welcomePages = () => context.pages().filter(page => page.url() === welcomeUrl);
  if (asks) {
    // The extension opens this page by itself once and takes over any empty tab for it. A tab opened here at the same moment
    // can be lost to that, so nothing is opened until the page is there, or the extension had no window to open it in.
    for (let i = 0; i < 100 && !welcomePages().length; i++) await new Promise(done => setTimeout(done, 100));
    if (!welcomePages().length) await (await context.newPage()).goto(welcomeUrl);
  }
  if (agree) {
    const [welcome] = welcomePages();
    await welcome.getByRole("button", { name: "Agree and turn on" }).click(); await welcome.getByText("The extension is on.").waitFor();
  }
  const linki = await context.newPage();
  if (agree) for (const page of welcomePages()) await page.close();
  if (!appPort) await linki.goto(LINKI);
  /** One request to the extension as the Linki page makes it. `answer` stands in for the Linki server. */
  const ask = (request, answer = "ok") => linki.evaluate(([request, answer]) => new Promise(resolve => {
    const id = crypto.randomUUID(), steps = [], batches = [], checks = [], tell = message => window.postMessage({ from: "linki-page", id, ...message }, location.origin);
    const hear = ({ data, origin }) => {
      if (origin !== location.origin || data?.from !== "linki-extension" || data.id !== id) return;
      if (data.type === "progress") steps.push(data.step);
      if (data.type === "batch" || data.type === "check") {
        (data.type === "batch" ? batches : checks).push(data);
        const stop = answer === "limit" && data.type === "batch" && batches.length > 1 ? "limit" : undefined;
        tell(answer === "refuse" ? { type: "answer", seq: data.seq, ok: false, error: "Refused by the fixture." } : { type: "answer", seq: data.seq, ok: true, stop });
      }
      if (data.type === "done") { window.removeEventListener("message", hear); resolve({ ...data, steps: [...new Set(steps)], batches, checks }); }
    };
    window.addEventListener("message", hear);
    tell({ type: "start", ...request });
  }), [request, answer]);
  const linkedInTabs = () => context.pages().filter(page => new URL(page.url()).hostname === "www.linkedin.com").length;
  return { context, linki, ask, linkedInTabs, welcomePages, welcomeUrl };
}
