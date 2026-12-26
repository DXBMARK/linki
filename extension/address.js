// Which Linki this extension works for.
// A package made for one address has it in its manifest, and nothing else is possible. The package for any address asks the
// person once, and Chrome then asks them to allow that one address.
const PATH = "/leadops/linki";
const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const HOST = new RegExp(`^(?=.{1,253}$)(?:${LABEL}\\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$`);
const inManifest = (chrome.runtime.getManifest().host_permissions ?? []).map(match => new URL(match.slice(0, -1)).hostname).find(host => host !== "www.linkedin.com") ?? null;

/** Whether the person chooses the address, or the package already has one. */
export const asksForAddress = inManifest === null;
const page = host => `https://${host}${PATH}`;
const origins = host => ({ origins: [`https://${host}/*`] });

/** The host name in what a person typed or copied from the address bar. Null when it cannot be a Linki. */
export function hostIn(typed) {
  const text = typed.trim();
  let url;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`); } catch { return null; }
  if (url.protocol !== "https:" || url.port || url.username || url.password || !HOST.test(url.hostname) || /(?:^|\.)linkedin\.com$/.test(url.hostname)) return null;
  return url.hostname;
}
/** The host this extension belongs to, or null while nobody has chosen one or Chrome no longer allows it. */
export async function host() {
  if (inManifest) return inManifest;
  const { host: chosen } = await chrome.storage.local.get("host");
  return typeof chosen === "string" && hostIn(chosen) === chosen && await chrome.permissions.contains(origins(chosen)) ? chosen : null;
}
/** Whether the person has agreed, and to this very Linki. A package for another address is the same extension to Chrome and finds
 * what the earlier one kept, so an agreement always names the address it was given for. */
export async function agreed() { const own = await host(); return own !== null && (await chrome.storage.local.get("agreed")).agreed === own; }
/** The address of its Linki, without a slash at the end, or null. */
export async function linki() { const own = await host(); return own && page(own); }
/** Chrome shows its own question here, so this must run straight from a click. */
export const allow = chosen => chrome.permissions.request(origins(chosen));

/** Puts the page script on the chosen Linki and on nothing else. Chrome may forget it when the extension is updated, so this also runs then. */
export async function watchLinki() {
  if (!asksForAddress) return;
  const address = await linki(), known = await chrome.scripting.getRegisteredContentScripts({ ids: ["linki"] });
  if (known.length) await chrome.scripting.unregisterContentScripts({ ids: ["linki"] });
  if (address) await chrome.scripting.registerContentScripts([{ id: "linki", matches: [address, `${address}?*`, `${address}/*`], js: ["linki.js"], runAt: "document_start" }]);
}
/** Keeps the chosen address and gives back the permission for an earlier one. */
export async function choose(chosen) {
  const { host: before } = await chrome.storage.local.get("host");
  await chrome.storage.local.set({ host: chosen });
  if (before && before !== chosen) await chrome.permissions.remove(origins(before)).catch(() => {});
  await watchLinki();
}
