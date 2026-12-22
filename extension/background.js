// Opens LinkedIn in a normal tab, reads the lead list or the account counters shown on the page and hands them to Linki.
// Sign-in, contract choice and any LinkedIn security check stay with the person at the browser.
const PER_PAGE = 25;
const PAGE_GAP_MS = 5_000;
const PAGE_LIMIT_MS = 60_000;
const PERSON_LIMIT_MS = 300_000;
const STAT_GAP_MS = 2_000;
const OWN_PROFILE = "https://www.linkedin.com/in/me/";
const LIST_URL = /^https:\/\/www\.linkedin\.com\/sales\/lists\/people\/\d{5,25}(?:[?#]|$)/;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
let busy = false;

chrome.runtime.onConnect.addListener(port => {
  const work = port.name === "import" ? importList : port.name === "stats" ? readStats : null;
  if (!work) return;
  let connected = true;
  port.onDisconnect.addListener(() => { connected = false; });
  const send = message => { if (connected) port.postMessage(message); };
  const nothing = { type: "done", leads: [], total: 0, page: 0 };
  port.onMessage.addListener(async request => {
    if (busy) return send({ ...nothing, error: "Linki is already reading LinkedIn in this browser. Wait for it to finish." });
    busy = true;
    try {
      send({ type: "done", ...await work(request, port.sender?.tab, send, () => connected) });
    } catch (error) {
      send({ ...nothing, error: error.message });
    } finally {
      busy = false;
    }
  });
});

async function importList({ url, limit }, linkiTab, send, wanted) {
  if (typeof url !== "string" || !LIST_URL.test(url)) throw new Error("Paste the link of a Sales Navigator lead list: https://www.linkedin.com/sales/lists/people/...");
  const start = new URL(url);
  const first = Math.max(1, Number.parseInt(start.searchParams.get("page") ?? "1", 10) || 1);
  const at = page => { const next = new URL(start); if (page > 1) next.searchParams.set("page", String(page)); else next.searchParams.delete("page"); return next.href; };
  const leads = new Map();
  let total = 0, page = first, error, keepTab = false;
  // LinkedIn only draws the rows of a tab that is showing, so the tab opens in front.
  const tab = await chrome.tabs.create({ url: at(first), active: true, windowId: linkiTab?.windowId });
  try {
    for (; ; page++) {
      if (page > first) { await pause(PAGE_GAP_MS); await chrome.tabs.update(tab.id, { url: at(page) }); }
      const read = await readPage(tab.id, at(page), page, send, wanted);
      const before = leads.size;
      for (const lead of read.leads) if (leads.size < limit) leads.set(lead.url.split(",")[0], lead);
      total = Math.max(total, read.total);
      send({ type: "progress", step: "reading", count: leads.size, total, page });
      if (leads.size >= limit && (total === 0 || (page - 1) * PER_PAGE + read.leads.length < total)) {
        error = `Stopped at today's import limit after ${leads.size} leads (page ${page}).`;
        break;
      }
      if (read.leads.length < PER_PAGE || leads.size === before || (total > 0 && page * PER_PAGE >= total)) break;
    }
  } catch (failure) {
    error = failure.message;
    keepTab = failure.keepTab === true;
  }
  if (!keepTab) await chrome.tabs.remove(tab.id).catch(() => {});
  if (!keepTab && linkiTab?.id) await chrome.tabs.update(linkiTab.id, { active: true }).catch(() => {});
  return { leads: [...leads.values()], total, page, ...(error ? { error } : {}) };
}

async function readPage(tabId, url, page, send, wanted) {
  let best = 0, bestSince = Date.now();
  return watch(tabId, url, { func: readRows }, (seen, deadline) => {
    if (page > 1 && seen.page !== page) return null;
    if (seen.leads.length !== best) { best = seen.leads.length; bestSince = Date.now(); }
    const expected = seen.total > 0 ? Math.min(PER_PAGE, Math.max(0, seen.total - (page - 1) * PER_PAGE)) : PER_PAGE;
    const settled = Date.now() - bestSince > 10_000;
    if (best > 0 && best >= seen.rows && (best >= expected || (seen.total === 0 && settled))) return seen;
    if (seen.total > 0 && expected === 0) return seen;
    if (Date.now() > deadline - 2_000 && best > 0) throw new Error(`Only ${best} of ${expected} leads on page ${page} could be read. Start the import again.`);
    return null;
  }, `LinkedIn showed no leads on page ${page}. Check that the LinkedIn account signed in to this browser can open this list.`, send, wanted);
}

// The counters the account owner sees on LinkedIn's own pages.
const STATS = [
  ["connections", "/mynetwork/invite-connect/connections/", "h1,h2,h3,span,p", "^(\\d[\\d,]*) connections?$"],
  ["pending", "/mynetwork/invitation-manager/sent/", "button,a,span,h1,h2,h3", "^People\\s*\\(?(\\d[\\d,]*)\\)?$"],
  ["profile_views", "/analytics/profile-views/", "*", "^(\\d[\\d,]*)\\s+Profile viewers\\b"],
];

async function readStats(_request, linkiTab, send, wanted) {
  const tab = await chrome.tabs.create({ url: OWN_PROFILE, active: true, windowId: linkiTab?.windowId });
  let keepTab = false;
  try {
    // /in/me/ leads to the profile of whoever is signed in, which tells Linki whose numbers these are.
    const own = await watch(tab.id, OWN_PROFILE, { func: () => ({ path: location.pathname }) },
      seen => (/^\/in\/me\/?$/.test(seen.path) ? null : seen), "LinkedIn did not show whose profile is signed in to this browser.", send, wanted, /^\/in\/[^/]+\/?$/);
    const result = { profile: decodeURIComponent(own.path.split("/")[2]) };
    for (const [name, path, selector, pattern] of STATS) {
      const url = "https://www.linkedin.com" + path;
      await pause(STAT_GAP_MS);
      await chrome.tabs.update(tab.id, { url });
      const seen = await watch(tab.id, url, { func: readCounter, args: [selector, pattern] }, found => (found.value === null ? null : found),
        `LinkedIn did not show the number of ${name.replace("_", " ")}. Nothing was changed.`, send, wanted);
      result[name] = seen.value;
      send({ type: "progress", step: "reading" });
    }
    return result;
  } catch (failure) {
    keepTab = failure.keepTab === true;
    throw failure;
  } finally {
    if (!keepTab) {
      await chrome.tabs.remove(tab.id).catch(() => {});
      if (linkiTab?.id) await chrome.tabs.update(linkiTab.id, { active: true }).catch(() => {});
    }
  }
}

/** Runs `script` in the tab each second until `accept` returns something, leaving sign-in and contract choice to the person. */
async function watch(tabId, url, script, accept, nothing, send, wanted, target) {
  const wantedPath = new URL(url).pathname.replace(/\/$/, "");
  const arrived = path => (target ? target.test(path) : path.replace(/\/$/, "") === wantedPath);
  let deadline = Date.now() + PAGE_LIMIT_MS, personAsked = false, reopened = 0, lostSince = 0, last = null;
  while (Date.now() < deadline) {
    await pause(1_000);
    if (!wanted()) throw new Error("The Linki page was closed.");
    if (!await chrome.tabs.get(tabId).catch(() => null)) throw new Error("The LinkedIn tab was closed before Linki finished reading.");
    // A page that is still changing cannot run the reader; the next round tries again.
    const [frame] = await chrome.scripting.executeScript({ target: { tabId }, ...script }).catch(() => []);
    const seen = frame?.result;
    if (!seen) continue;
    if (!arrived(seen.path)) {
      const step = /^\/(login|uas|authwall|signup)|^\/sales\/login|^\/checkpoint\/(?!enterprise)/.test(seen.path) || seen.path === "/" ? "sign-in"
        : seen.path.startsWith("/sales/contract-chooser") ? "contract" : null;
      if (step) {
        if (!personAsked) { personAsked = true; deadline = Date.now() + PERSON_LIMIT_MS; }
        lostSince = 0;
        last = step;
        send({ type: "progress", step });
      } else if (!seen.path.startsWith("/checkpoint/enterprise")) {
        lostSince ||= Date.now();
        if (Date.now() - lostSince > 6_000 && reopened < 2) { reopened++; lostSince = 0; await chrome.tabs.update(tabId, { url }); }
      }
      continue;
    }
    if (last) { last = null; deadline = Date.now() + PAGE_LIMIT_MS; }
    const accepted = accept(seen, deadline);
    if (accepted) return accepted;
  }
  const stop = new Error(last === "sign-in" ? "LinkedIn is signed out in this browser. Sign in on the open LinkedIn tab, then start again."
    : last === "contract" ? "Sales Navigator is waiting for a contract to be chosen on the open LinkedIn tab. Choose it, then start again."
      : nothing);
  stop.keepTab = Boolean(last);
  throw stop;
}

// The two readers below run inside the LinkedIn page, so they must not use anything defined outside themselves.
function readCounter(selector, pattern) {
  const wanted = new RegExp(pattern, "i");
  const text = [...document.querySelectorAll(selector)].map(node => (node.innerText ?? "").trim()).find(line => line.length < 100 && wanted.test(line));
  return { path: location.pathname, value: text ? Number.parseInt(wanted.exec(text)[1].replace(/,/g, ""), 10) : null };
}

function readRows() {
  const lines = node => (node?.innerText ?? "").split("\n").map(line => line.trim()).filter(Boolean);
  const rows = [...document.querySelectorAll("tr")].filter(row => row.querySelector('a[href*="/sales/lead/"]'));
  const leads = rows.map(row => {
    const link = [...row.querySelectorAll('a[href*="/sales/lead/"]')].find(a => a.innerText.trim());
    if (!link) return null;
    const about = lines(row.cells[0]);
    const degreeAt = about.findIndex(line => /^(?:·\s*)?(1st|2nd|3rd)\+?$/.test(line));
    const badgeAt = about.indexOf("Saved Badge");
    const titleAt = Math.max(degreeAt, badgeAt);
    const company = lines(row.cells[1])[0];
    return {
      url: "https://www.linkedin.com" + link.pathname,
      name: lines(link)[0],
      degree: degreeAt < 0 ? null : Number.parseInt(about[degreeAt].replace(/\D+/, ""), 10),
      title: titleAt < 0 ? null : about.slice(titleAt + 1).join(" ") || null,
      company: !company || company === "Add Account" ? null : company,
      location: lines(row.cells[2]).join(" ") || null,
    };
  }).filter(Boolean);
  rows.at(leads.length < rows.length ? leads.length : -1)?.scrollIntoView({ block: "center" });
  const count = /([\d,.]+)\s*total results/i.exec(document.body?.innerText ?? "");
  return {
    path: location.pathname,
    page: Number.parseInt(new URLSearchParams(location.search).get("page") ?? "1", 10),
    rows: rows.length,
    total: count ? Number.parseInt(count[1].replace(/\D/g, ""), 10) : 0,
    leads,
  };
}
