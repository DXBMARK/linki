// The panel behind the extension's icon. It shows what Linki's server says and opens the right page of Linki.
// It reads nothing on LinkedIn, starts nothing by itself and keeps nothing.
const manifest = chrome.runtime.getManifest();
const reads = Boolean(manifest.content_scripts); // the companion edition has no part that reads LinkedIn
// The one address in the manifest that is not LinkedIn. Each ends in "/*".
const LINKI = manifest.host_permissions.map(match => new URL(match.slice(0, -1))).find(({ hostname }) => !hostname.endsWith(".linkedin.com")).href + "leadops/linki";
const find = id => document.getElementById(id);
const make = (tag, props = {}, ...children) => { const node = Object.assign(document.createElement(tag), props); node.append(...children); return node; };
const when = utc => new Date(utc.replace(" ", "T") + "Z").toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const count = n => n.toLocaleString("en-GB");

/** A step opens in its own tab: an open Linki page may be reading or holding something unsaved. */
async function go(path) {
  await chrome.tabs.create({ url: LINKI + path });
  window.close();
}
/** Linki itself: the tab that is already open, or a new one. */
async function home() {
  const [open] = await chrome.tabs.query({ url: [LINKI, LINKI + "/*"], currentWindow: true });
  if (!open) return go("/");
  await chrome.tabs.update(open.id, { active: true });
  window.close();
}
const state = (text, tone) => { find("state").textContent = text; find("state").className = `state ${tone}`; };
/** One thing to say and one thing to do. */
function message(title, text, button, act) {
  const go = make("button", { type: "button", className: "main", textContent: button });
  go.addEventListener("click", act);
  find("main").replaceChildren(make("p", { style: "font-weight:600", textContent: title }), make("p", { className: "quiet", textContent: text }), go);
}

const KIND = { import: "Import", list_sync: "Relationship sync", account_sync: "Account numbers", email_lookup: "Email lookup" };
const RESULT = { done: ["complete", "good"], running: ["running", "warn"], queued: ["waiting", "warn"], paused: ["paused", "warn"], incomplete: ["incomplete", "warn"], canceled: ["cancelled", "quiet"], error: ["failed", "bad"], scheduled: ["scheduled", "warn"] };

function show(data, chosen) {
  const list = data.lists.find(l => l.id === chosen) ?? data.lists[0];
  if (!list) state("Connected", "good");
  if (!list) return message("No lists yet", "Make a list in Linki, then bring people into it.", "Make a list", () => go("/lists?do=new"));
  const account = data.accounts.find(a => a.id === list.account_id) ?? (data.accounts.length === 1 && data.accounts[0]) ?? null;
  const running = data.latest.find(j => j.status === "running" && j.kind !== "email_lookup"), looking = data.latest.find(j => j.kind === "email_lookup" && ["running", "queued"].includes(j.status) && j.list_id === list.id);
  const noReading = !reads ? "This edition does not read LinkedIn." : !data.reading ? "Reading LinkedIn is turned off on this server." : !account ? "Add a LinkedIn account in Linki first." : !account.profile ? "Confirm which LinkedIn profile this account is, in Setup." : running ? "Another read is running. Wait for it, or pause it in its tab." : null;
  const actions = [
    ["Import people", !reads || !data.reading ? "From a CSV file" : list.linked ? "Read the saved Sales Navigator list again, or choose a file" : "From a Sales Navigator list or a file", reads ? running && "Another read is running. Wait for it, or pause it in its tab." : null, `/lists/${list.id}?do=import`],
    ["Sync relationships", "Who in this list is connected now. Nobody is added", noReading ?? (!list.linked ? "Import this list from Sales Navigator once." : null), `/lists/${list.id}?do=sync`],
    ["Find work emails", "On the companies' own websites", data.finder === "off" ? "The email finder is not connected on this server." : data.finder === "unreachable" ? "The email finder does not answer right now." : !list.members ? "This list is empty." : looking ? "A lookup for this list is running." : null, `/lists/${list.id}?do=emails`],
    ["Update account numbers", account?.numbers_read_at ? `Connections, invitations, viewers. Last read ${when(account.numbers_read_at)}` : "Connections, invitations and profile viewers", noReading, "/#account"],
  ];
  const select = make("select", { id: "list" }, ...data.lists.map(l => make("option", { value: l.id, textContent: `${l.name} (${count(l.members)})`, selected: l.id === list.id })));
  select.addEventListener("change", () => { show(data, select.value); find("list").focus(); });
  const rows = actions.map(([name, text, reason, path], i) => {
    const row = make("button", { type: "button", className: "action" }, make("b", { textContent: name }), make("span", { className: "quiet", textContent: reason || text }));
    if (reason) row.setAttribute("aria-disabled", "true"); else row.addEventListener("click", () => go(path));
    row.id = `action-${i}`;
    return make("li", {}, row);
  });
  const last = data.latest.find(j => j.list_id === list.id), [word, tone] = RESULT[last?.status] ?? ["not run yet", "quiet"];
  const about = make("div", { className: "last" }, last
    ? make("p", {}, `${KIND[last.kind] ?? last.kind} `, make("strong", { className: tone, textContent: word }), last.read === null ? "" : `, ${count(last.read)}${last.total ? ` of ${count(last.total)}` : ""} ${last.kind === "email_lookup" ? "checked" : "read"}`)
    : make("p", { textContent: "Nothing has run for this list yet." }));
  if (last?.status === "running" && last.total) about.append(make("progress", { value: last.read ?? 0, max: last.total, ariaLabel: "Progress" }));
  if (last) about.append(make("p", { className: "quiet", textContent: last.error ?? when(last.at) }));
  if (last && ["paused", "incomplete", "error"].includes(last.status)) { const recover = make("button", { type: "button", className: "link", textContent: "Open the list to continue" }); recover.addEventListener("click", () => go(`/lists/${list.id}`)); about.append(recover); }
  find("main").replaceChildren(
    make("p", { style: "font-weight:600;overflow-wrap:anywhere", textContent: account ? account.name : "No LinkedIn account" }),
    make("p", { className: "quiet", style: "overflow-wrap:anywhere", textContent: !account ? "Add one in Linki, under Settings." : !account.profile ? "Its LinkedIn profile is not confirmed yet." : list.account_id ? `linkedin.com/in/${account.profile}. This list belongs to it.` : `linkedin.com/in/${account.profile}. This list is not linked to an account yet.` }),
    make("label", { htmlFor: "list", textContent: "List" }), select, make("ul", { className: "actions" }, ...rows), about);
  state(running ? "Reading" : "Connected", running ? "warn" : "good");
}

async function start() {
  find("version").textContent = `Version ${manifest.version}`;
  find("open").addEventListener("click", home);
  find("privacy").hidden = !reads; // the companion reads nothing, so it has no such page
  find("privacy").addEventListener("click", () => { chrome.runtime.openOptionsPage(); window.close(); });
  if (reads && (await chrome.storage.local.get("agreed")).agreed !== true) {
    state("Off", "warn");
    return message("The extension is off", "See what it reads and where it goes, then decide.", "Read and decide", () => { chrome.runtime.openOptionsPage(); window.close(); });
  }
  let answer;
  try { answer = await fetch(`${LINKI}/api/panel`, { credentials: "include", cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(12_000) }); } catch { answer = null; }
  if (!answer || answer.status >= 500) { state("Not reachable", "bad"); return message("Linki does not answer", "Nothing was changed. Check the connection, or try again in a minute.", "Try again", () => location.reload()); }
  const data = answer.ok && /json/.test(answer.headers.get("content-type") ?? "") ? await answer.json().catch(() => null) : null;
  if (!data?.lists) { state("Signed out", "warn"); return message("Sign in to Linki", "The panel shows your lists once you are signed in.", "Sign in", home); }
  // The list that is open in Linki is the one meant here.
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true, url: LINKI + "/*" });
  show(data, /\/lists\/([\w-]+)/.exec(tab?.url ?? "")?.[1]);
}
start();
