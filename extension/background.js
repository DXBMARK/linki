// Opens LinkedIn in a normal tab, reads the lead list or the account counters shown on the page and hands them to Linki.
// Sign-in, contract choice and any LinkedIn security check stay with the person at the browser.
// Every read starts and ends by looking at whose profile is signed in; Linki keeps nothing that was read in between
// unless both looks show the account it was asked for.
const PER_PAGE = 25;
const CHECK_EVERY = 10;
const PAGE_GAP_MS = 5_000;
const PAGE_LIMIT_MS = 60_000;
const PERSON_LIMIT_MS = 300_000;
const ANSWER_LIMIT_MS = 60_000;
const STAT_GAP_MS = 2_000;
const OWN_PROFILE = "https://www.linkedin.com/in/me/";
const LIST_URL = /^https:\/\/www\.linkedin\.com\/sales\/lists\/people\/\d{5,25}$/;
const ID = /^[\w-]{8,64}$/;
// Linki's own address, with or without anything after it: the dashboard has no slash at the end.
const LINKI = chrome.runtime.getManifest().content_scripts[0].matches.filter(match => match.endsWith("/*")).map(match => match.slice(0, -2));
const isLinki = url => { const { origin, pathname } = new URL(url); return LINKI.some(page => origin + pathname === page || (origin + pathname).startsWith(page + "/")); };
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const WORK = { identify, list: readList, stats: readStats };
let busy = false;

// Nothing is read before the person has seen what is read and where it goes, and has agreed.
const agreed = async () => (await chrome.storage.local.get("agreed")).agreed === true;
const askToAgree = () => chrome.runtime.openOptionsPage().catch(() => {}); // without an open window the next request asks again
chrome.runtime.onInstalled.addListener(async () => { if (!await agreed()) await askToAgree(); });

chrome.runtime.onConnect.addListener(port => {
  const { id, tab, frameId, url } = port.sender ?? {};
  if (id !== chrome.runtime.id || !tab?.id || frameId !== 0 || !url || !isLinki(url)) return port.disconnect();
  let started = false, connected = true, answer = null, seq = 0;
  port.onDisconnect.addListener(() => { connected = false; answer?.(null); });
  const send = message => { if (connected) port.postMessage(message); };
  const job = {
    linkiTab: tab,
    wanted: () => connected,
    progress: (step, more) => send({ type: "progress", step, ...more }),
    /** Hands something to Linki and waits until it is stored. */
    async deliver(message) {
      const current = ++seq;
      const reply = new Promise(resolve => { answer = value => { if (value === null || value.seq === current) resolve(value); }; });
      send({ ...message, seq: current });
      const deadline = Date.now() + ANSWER_LIMIT_MS;
      for (;;) {
        const got = await Promise.race([reply, pause(10_000).then(() => undefined)]);
        if (got === null) throw new Error("The Linki page was closed.");
        if (got) {
          answer = null;
          if (got.ok !== true) throw new Error(typeof got.error === "string" ? got.error : "Linki could not store what was read.");
          return got;
        }
        if (Date.now() > deadline) throw new Error("Linki did not answer. Check the connection, then continue.");
        await chrome.runtime.getPlatformInfo(); // keeps this worker awake while it waits
      }
    },
  };
  port.onMessage.addListener(async request => {
    if (request?.type === "answer") return answer?.(request);
    if (request?.type !== "start" || started) return;
    started = true;
    const work = Object.hasOwn(WORK, request.op) ? WORK[request.op] : null;
    if (!work || !ID.test(request.id)) return send({ type: "done", error: "This version of the Linki extension does not know this step." });
    if (!await agreed()) {
      await askToAgree();
      return send({ type: "done", code: "consent", error: "The Linki extension is not turned on yet. Read its page in the new tab and choose Agree and turn on, then start again." });
    }
    if (busy) return send({ type: "done", error: "Linki is already reading LinkedIn in this browser. Wait for it to finish." });
    busy = true;
    try {
      send({ type: "done", ...await inTab(request, job, work) });
    } catch (error) {
      send({ type: "done", error: error.message, ...(error.code ? { code: error.code } : {}) });
    } finally {
      busy = false;
    }
  });
});

/** Runs one read in its own LinkedIn tab. LinkedIn only draws the rows of a tab that is showing, so it opens in front. */
async function inTab(request, job, work) {
  if (work === readList && !(LIST_URL.test(request.url) && Number.isInteger(request.start_page) && request.start_page >= 1)) {
    throw new Error("Paste the link of a Sales Navigator lead list: https://www.linkedin.com/sales/lists/people/...");
  }
  const tab = await chrome.tabs.create({ url: OWN_PROFILE, active: true, windowId: job.linkiTab.windowId });
  let keepTab = false;
  try {
    const profile = await whoIsSignedIn(tab.id, job, true);
    if (work === identify) return { profile };
    if (profile !== request.profile) throw refuse("other-account", `This browser is signed in to LinkedIn as linkedin.com/in/${profile}, but this account in Linki is linkedin.com/in/${request.profile}. Nothing was changed.`);
    return await work(request, job, tab.id, profile);
  } catch (failure) {
    keepTab = failure.keepTab === true;
    throw failure;
  } finally {
    if (!keepTab) {
      await chrome.tabs.remove(tab.id).catch(() => {});
      await chrome.tabs.update(job.linkiTab.id, { active: true }).catch(() => {});
    }
  }
}
function identify() {}
function refuse(code, message) { return Object.assign(new Error(message), { code }); }

/** /in/me/ is the profile of whoever is signed in. LinkedIn used to replace the address with the profile's own; since
 *  December 2026 it may stay, and then the page's edit link says whose it is. Only the first look may wait for a person to sign in. */
async function whoIsSignedIn(tabId, job, first = false) {
  if (!first) { await pause(STAT_GAP_MS); await chrome.tabs.update(tabId, { url: OWN_PROFILE }); }
  const own = await watch(tabId, OWN_PROFILE, { func: readOwner },
    seen => (/^\/in\/me\/?$/.test(seen.path) ? seen.owner && { path: `/in/${seen.owner}/` } : seen), "LinkedIn did not show whose profile is signed in to this browser.", job, first, /^\/in\/[^/]+\/?$/);
  return decodeURIComponent(own.path.split("/")[2]).toLowerCase();
}

async function readList({ url, start_page }, job, tabId, profile) {
  const at = page => (page > 1 ? `${url}?page=${page}` : url);
  const seen = new Set();
  let count = 0;
  for (let page = start_page, unchecked = 0; ; page++) {
    if (page > start_page) await pause(PAGE_GAP_MS);
    await chrome.tabs.update(tabId, { url: at(page) });
    const read = await readPage(tabId, at(page), page, job);
    const fresh = read.leads.filter(lead => !seen.has(lead.url.split(",")[0]));
    for (const lead of fresh) seen.add(lead.url.split(",")[0]);
    const end = read.leads.length < PER_PAGE || fresh.length === 0 || (read.total > 0 && page * PER_PAGE >= read.total);
    const { stop } = await job.deliver({ type: "batch", page, total: read.total, leads: read.leads });
    if (!stop) { count += read.leads.length; unchecked++; }
    job.progress("reading", { count, total: read.total, page });
    if (!stop && !end && unchecked < CHECK_EVERY) continue;
    // Linki applies the pages above only after this second look at the account.
    job.progress("checking", { count, total: read.total, page });
    const now = await whoIsSignedIn(tabId, job);
    await job.deliver({ type: "check", profile: now, last: !stop && end });
    if (now !== profile) throw refuse("other-account", "The LinkedIn account changed while the list was being read. The pages since the last check were discarded.");
    if (stop) return { stopped: "limit" };
    if (end) return {};
    unchecked = 0;
  }
}

async function readPage(tabId, url, page, job) {
  let best = 0, bestSince = Date.now();
  return watch(tabId, url, { func: readRows }, (seen, deadline) => {
    if (seen.page !== page) return null;
    if (seen.leads.length !== best) { best = seen.leads.length; bestSince = Date.now(); }
    const expected = seen.total > 0 ? Math.min(PER_PAGE, Math.max(0, seen.total - (page - 1) * PER_PAGE)) : PER_PAGE;
    const settled = Date.now() - bestSince > 10_000;
    if (best > 0 && best >= seen.rows && (best >= expected || (seen.total === 0 && settled))) return seen;
    if (seen.total > 0 && expected === 0) return seen;
    if (Date.now() > deadline - 2_000 && best > 0) throw new Error(`Only ${best} of ${expected} leads on page ${page} could be read. Continue to try this page again.`);
    return null;
  }, `LinkedIn showed no leads on page ${page}. Check that the LinkedIn account signed in to this browser can open this list.`, job);
}

// The counters the account owner sees on LinkedIn's own pages.
const STATS = [
  ["connections", "/mynetwork/invite-connect/connections/", "h1,h2,h3,span,p", "^([\\d,]+) connections?$"],
  ["pending", "/mynetwork/invitation-manager/sent/", "button,a,span,h1,h2,h3", "^People\\s*\\(?([\\d,]+)\\)?$"],
  ["profile_views", "/analytics/profile-views/", "*", "^([\\d,]+)\\s+Profile viewers\\b"],
];

async function readStats(_request, job, tabId, profile) {
  const result = { profile, period: null };
  for (const [name, path, selector, pattern] of STATS) {
    const url = "https://www.linkedin.com" + path;
    await pause(STAT_GAP_MS);
    await chrome.tabs.update(tabId, { url });
    const seen = await watch(tabId, url, { func: readCounter, args: [selector, pattern] }, found => (found.value === null ? null : found),
      `LinkedIn did not show the exact number of ${name.replace("_", " ")}. Nothing was changed.`, job);
    result[name] = seen.value;
    if (name === "profile_views") result.period = seen.period;
    job.progress("reading");
  }
  job.progress("checking");
  result.profile_after = await whoIsSignedIn(tabId, job);
  if (result.profile_after !== profile) throw refuse("other-account", "The LinkedIn account changed while the numbers were being read. Nothing was changed.");
  return result;
}

/** Runs `script` in the tab each second until `accept` returns something, leaving sign-in and contract choice to the person.
 *  Signing in is only waited for when `maySignIn`: later on it could mean another account. */
async function watch(tabId, url, script, accept, nothing, job, maySignIn = false, target = null) {
  const wantedPath = new URL(url).pathname.replace(/\/$/, "");
  const arrived = path => (target ? target.test(path) : path.replace(/\/$/, "") === wantedPath);
  let deadline = Date.now() + PAGE_LIMIT_MS, personAsked = false, reopened = 0, lostSince = 0, signInSince = 0, last = null;
  while (Date.now() < deadline) {
    await pause(1_000);
    if (!job.wanted()) throw new Error("The Linki page was closed.");
    if (!await chrome.tabs.get(tabId).catch(() => null)) throw new Error("The LinkedIn tab was closed before Linki finished reading.");
    // A page that is still changing cannot run the reader; the next round tries again.
    const [frame] = await chrome.scripting.executeScript({ target: { tabId }, ...script }).catch(() => []);
    const seen = frame?.result;
    if (!seen) continue;
    if (!arrived(seen.path)) {
      const step = /^\/(login|uas|authwall|signup)|^\/sales\/login|^\/checkpoint\/(?!enterprise)/.test(seen.path) || seen.path === "/" ? "sign-in"
        : seen.path.startsWith("/sales/contract-chooser") ? "contract" : null;
      if (step === "sign-in" && !maySignIn) {
        // Sales Navigator passes through its own sign-in address for a moment; a page that stays there wants a person.
        signInSince ||= Date.now();
        if (!seen.path.startsWith("/sales/login") || Date.now() - signInSince > 6_000) {
          const stop = refuse("signed-out", "LinkedIn asked to sign in again while Linki was reading. What was read since the last check was discarded. Sign in, then continue.");
          stop.keepTab = true;
          throw stop;
        }
        continue;
      }
      if (step) {
        if (!personAsked) { personAsked = true; deadline = Date.now() + PERSON_LIMIT_MS; }
        lostSince = 0;
        last = step;
        job.progress(step);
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
  const stop = refuse(last === "sign-in" ? "signed-out" : last === "contract" ? "contract" : "unreadable",
    last === "sign-in" ? "LinkedIn is signed out in this browser. Sign in on the open LinkedIn tab, then start again."
      : last === "contract" ? "Sales Navigator is waiting for a contract to be chosen on the open LinkedIn tab. Choose it, then start again."
        : nothing);
  stop.keepTab = Boolean(last);
  throw stop;
}

// The three readers below run inside the LinkedIn page, so they must not use anything defined outside themselves.
/** LinkedIn offers "edit" only to the owner of a profile. Links that disagree, or none, name nobody. */
function readOwner() {
  const owners = new Set([...document.querySelectorAll('main a[href*="/edit/intro"]')].map(link => /^\/in\/([^/]+)\/edit\/intro\/?$/.exec(new URL(link.href, location.href).pathname)?.[1]).filter(name => name && name !== "me"));
  return { path: location.pathname, owner: owners.size === 1 ? [...owners][0] : null };
}

function readCounter(selector, pattern) {
  const wanted = new RegExp(pattern, "i");
  const texts = [...document.querySelectorAll(selector)].map(node => (node.innerText ?? "").trim());
  const text = texts.find(line => line.length < 100 && wanted.test(line));
  const digits = text ? wanted.exec(text)[1] : "";
  // Only a complete number counts: 2315 or 2,315, never 1.2K, 500+ or 1,2.
  const value = /^(\d+|\d{1,3}(,\d{3})+)$/.test(digits) ? Number.parseInt(digits.replace(/,/g, ""), 10) : null;
  return { path: location.pathname, value, period: texts.find(line => /^Past \d{1,3} days$/.test(line)) ?? null };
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
  const count = /(?:^|\s)(\d+|\d{1,3}(?:[,.]\d{3})+)\s+total results/i.exec(document.body?.innerText ?? "");
  return {
    path: location.pathname,
    page: Number.parseInt(new URLSearchParams(location.search).get("page") ?? "1", 10),
    rows: rows.length,
    total: count ? Number.parseInt(count[1].replace(/\D/g, ""), 10) : 0,
    leads,
  };
}
