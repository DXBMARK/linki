// Reading a company's website: which address stands next to which name, what stays closed, and how a name becomes a website.
// Every person, company and page is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { callsItself, placeOf, resolveCompany, suggestDomains } from "../lib/openenrich/resolve.ts";
import { findPerson, getPage, mayRead, nameAt, parsePage, robotRules, siteReader } from "../lib/openenrich/site.ts";

const zoe = { first: "Zoë", last: "Byrne" };
const site = pages => { const asked = []; return { asked, get: async (url, onSite) => { const u = new URL(url); asked.push(u.href); const page = pages[u.href]; if (page === undefined || (onSite && !onSite(u.hostname))) return null; return typeof page === "string" ? { url: u.href, html: page } : { url: page.to, html: page.html }; } }; };
const find = (html, name = zoe, extra = {}) => findPerson({ domain: "acme.co.uk", pages: [parsePage("https://acme.co.uk/team", html)], ...extra }, name);

test("a page becomes text without running or trusting anything in it", () => {
  const page = parsePage("https://acme.co.uk/", `<!doctype html><title>Acme &amp; Co</title><meta property="og:site_name" content="Acme Estates">
    <script>var a = "<p>hidden@acme.co.uk</p>"</script><style>p{}</style><!-- old@acme.co.uk --><h1>Our <b>team</b></h1>
    <a title="a > b" href='/people/zoe'><span>Zoë</span><span>Byrne</span></a><p>Broken <a href="mailto:Zoe%2EByrne@acme.co.uk?subject=x">write</p><img src=x onerror=1`);
  assert.deepEqual([page.title, page.heading, page.site], ["Acme & Co", "Our team", ["Acme Estates"]]);
  assert.deepEqual(page.links, [{ url: "https://acme.co.uk/people/zoe", text: "Zoë Byrne" }]);
  assert.match(page.blocks.join("|"), /Zoe\.Byrne@acme\.co\.uk/); assert.doesNotMatch(page.blocks.join("|"), /hidden|old@/);
  const began = performance.now(); parsePage("https://acme.co.uk/", "<a ".repeat(200_000)); parsePage("https://acme.co.uk/", "<!--".repeat(200_000)); assert.ok(performance.now() - began < 5_000, "a hostile page does not hold the server");
});
test("only an address shown with the person's name is theirs", () => {
  const card = (name, role, email) => `<div><h3>${name}</h3><p>${role}</p><a href="mailto:${email}">Email</a></div>`;
  const team = card("Adam Smith", "Partner", "as@acme.co.uk") + card("Zoë Byrne", "Head of Lettings", "zb@acme.co.uk") + card("Zoë Carter", "Broker", "zoe.carter@acme.co.uk");
  assert.deepEqual(find(team).seen.map(s => [s.email, s.via]), [["as@acme.co.uk", null], ["zb@acme.co.uk", "beside_name"], ["zoe.carter@acme.co.uk", null]]);
  assert.equal(find(team).seen[1].role, "Head of Lettings Email".replace(" Email", ""));
  // The name without an address, then a colleague with one: the address is near the name but not in the person's own entry.
  const gap = find("<p>Zoë Byrne</p><p>Partner</p><p>Adam Smith</p><p>adam.smith@acme.co.uk</p>");
  assert.equal(gap.seen[0].via, "beside_name", "near the name"); assert.equal(gap.named_on, "https://acme.co.uk/team");
  assert.equal(find("<p>Zoë Byrne</p><p>Partner</p><p>Zack Byrne</p><p>zbyrne@acme.co.uk</p>").seen[0].via, null, "a relative listed in between");
  assert.deepEqual(find("<h1>Zoë Byrne</h1><p>Call us</p><footer>info@acme.co.uk</footer>").mailbox, "info@acme.co.uk");
  assert.equal(find(`<p>${"word ".repeat(90)}</p>`.replace("word", "Zoë Byrne") + "<p>zbyrne@acme.co.uk</p>").seen[0].via, null, "far away on the page is not beside");
  assert.equal(find("<title>Zoë Byrne | Acme</title><h1>Zoë Byrne</h1><p>" + "word ".repeat(90) + "</p><p>zbyrne@acme.co.uk</p>").seen[0].via, "own_page");
  assert.equal(find(`<script type="application/ld+json">{"@graph":[{"@type":"Person","name":"Zoe Byrne","email":"mailto:zoe@acme.co.uk","jobTitle":"Director"}]}</script>`).seen[0].via, "structured_data");
  assert.deepEqual(find("<p>Zoë Byrne zoe.byrne@gmail.com zoe@acme.co.uk.evil.com</p>").seen, [], "addresses elsewhere are not collected");
  assert.equal(nameAt(["zoe", "van", "der", "byrne"], zoe), 0); assert.equal(nameAt(["zoe", "a", "b", "c", "byrne"], zoe), -1);
});
test("reading stays on the website, follows robots.txt and stops after a few pages", async () => {
  const links = Array.from({ length: 30 }, (_, i) => `<a href="/team/${i}">Person ${i}</a>`).join("");
  const pages = { "https://acme.co.uk/robots.txt": "User-agent: *\nDisallow: /private\n\nUser-agent: other\nDisallow: /", "https://acme.co.uk/": `<a href="/private/team">x</a><a href="https://elsewhere.com/team">y</a><a href="/about.pdf">z</a>${links}<a href="/who/zoe-byrne">Zoë Byrne</a>`, "https://acme.co.uk/who/zoe-byrne": "<h1>Zoë Byrne</h1><p>zb@acme.co.uk</p>" };
  for (let i = 0; i < 30; i++) pages[`https://acme.co.uk/team/${i}`] = `<p>Person ${i}</p>`;
  const { get, asked } = site(pages), reader = siteReader(get), first = await reader.read("acme.co.uk", "Byrne");
  assert.equal(first.pages.length, 8); assert.equal(first.pages[1].url, "https://acme.co.uk/who/zoe-byrne", "the person's own page comes first");
  assert.ok(!asked.some(u => /private|elsewhere|pdf/.test(u)));
  const before = asked.length, again = await reader.read("acme.co.uk", "Byrne"); assert.equal(asked.length, before); assert.deepEqual([again.cached, again.requests], [true, 0]);
  // Real files close single addresses with "*" and "$". The rest of the website stays readable, and the longest rule decides.
  const may = (robots, path) => mayRead(robotRules(robots), path), all = "User-agent: *\n";
  for (const rule of ["/*tel:", "*{*", "/*?orderby=", "/?s=*", "/*.pdf$", ""]) assert.equal(may(`${all}Disallow: ${rule}`, "/team"), true, rule);
  for (const [rule, path] of [["/*?orderby=", "/team?orderby=x"], ["/*.pdf$", "/a/b.pdf"], ["/team$", "/team"], ["/te*m", "/tea/m/x"], ["/", "/team"], ["*", "/team"]]) assert.equal(may(`${all}Disallow: ${rule}`, path), false, rule);
  assert.equal(may(`${all}Disallow: /team$`, "/team/x"), true); assert.equal(may(`${all}Disallow: /\nAllow: /team`, "/team/x"), true); assert.equal(may(`${all}Disallow: /team/x\nAllow: /team`, "/team/x"), false); assert.equal(may(`${all}Disallow: /team\nAllow: /team`, "/team"), true);
  assert.equal(may("User-agent: a\nUser-agent: *\nDisallow: /x\nUser-agent: b\nDisallow: /", "/team"), true); assert.equal(may("User-agent: a\nUser-agent: *\nDisallow: /x", "/x1"), false);
  const shut = site({ "https://shut.co.uk/robots.txt": "User-agent: *\nDisallow: /", "https://shut.co.uk/": "<title>Shut</title>" });
  assert.equal((await siteReader(shut.get).read("shut.co.uk")).pages.length, 0); assert.equal(await siteReader(shut.get).home("shut.co.uk"), null);
});
test("a page address that could reach the private network is refused before connecting", async () => {
  for (const url of ["http://127.0.0.1/", "http://[::1]/", "https://169.254.169.254/latest", "http://localhost/", "http://acme.co.uk:8080/", "https://user@acme.co.uk/", "ftp://acme.co.uk/"]) assert.equal(await getPage(url, null), null, url);
  assert.equal(await getPage("https://acme.co.uk/", host => host === "other.com"), null);
});

const world = pages => ({ reader: siteReader(site(pages).get), publicWebsite: async domain => Object.keys(pages).some(u => new URL(u).hostname === domain) });
const uk = "London Area, United Kingdom";
test("a name becomes a website only when the website says so itself", async () => {
  assert.deepEqual(suggestDomains("Acme Estates Ltd", "uk"), ["acmeestates.co.uk", "acmeestates.com", "acmeestates.uk", "acme-estates.co.uk", "acme-estates.com", "acme-estates.uk"]);
  assert.ok(suggestDomains("Meridian Park International Property Ltd", "uk").some(domain => domain === "meridianpark.com"));
  assert.equal(callsItself(parsePage("https://meridianpark.com/", "<title>Meridian Park International Property</title>"), "Meridian Park International Property Ltd"), true);
  assert.deepEqual([placeOf("Dubai, United Arab Emirates"), placeOf(uk), placeOf("Paris"), placeOf(null)], ["uae", "uk", null, null]);
  const home = (title, body) => `<title>${title}</title><p>${body}</p>`, resolve = (company, pages, where = uk) => resolveCompany(company, where, world(pages));
  const good = await resolve("Acme Estates Ltd", { "https://acmeestates.co.uk/": home("Acme Estates | Property", "Call +44 20 0000 0000") });
  assert.deepEqual([good.status, good.domain], ["found", "acmeestates.co.uk"]);
  // The same name in another country, a parked name, and another company are not accepted.
  const other = await resolve("Acme Estates Ltd", { "https://acmeestates.com/": home("Acme Estates", "Austin, Texas") });
  assert.deepEqual([other.status, other.domain, other.tried.find(t => t.domain === "acmeestates.com").result], ["ambiguous", null, "other_place"]);
  assert.equal((await resolve("Acme Estates Ltd", { "https://acmeestates.co.uk/": home("acmeestates.co.uk", "This domain is for sale: Acme Estates") })).status, "not_found");
  assert.equal((await resolve("Acme Estates Ltd", { "https://acmeestates.co.uk/": home("Northwind", "London") })).status, "not_found");
  // Two websites that both fit are a question for a person. One that leads to the other is one website.
  const two = { "https://acmeestates.co.uk/": home("Acme Estates", "London"), "https://acme-estates.co.uk/": home("Acme Estates", "Leeds, England") };
  assert.equal((await resolve("Acme Estates", two)).status, "ambiguous");
  assert.equal((await resolve("Acme Estates", { ...two, "https://acme-estates.co.uk/": { to: "https://www.acmeestates.co.uk/", html: two["https://acmeestates.co.uk/"] } })).domain, "acmeestates.co.uk");
  assert.equal((await resolve("Acme Estates", two, "Paris")).status, "ambiguous", "without a known country nothing is certain");
  assert.equal((await resolve("Acme", { "https://acme.co.uk/": home("Acme", "London") })).status, "ambiguous", "one short word has namesakes");
  assert.equal((await resolve(null, {})).status, "not_found");
  assert.equal(callsItself(parsePage("https://x.co.uk/", "<title>Home</title><p>We sell to Acme Estates and others</p>"), "Acme Estates"), false, "mentioning a company is not being it");
  assert.equal(callsItself(parsePage("https://x.co.uk/", "<title>Home</title><footer>© 2026 Acme Estates Limited</footer>"), "Acme Estates"), true);
});
