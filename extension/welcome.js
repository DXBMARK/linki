// The person's decision and, in the package for any address, the address of their Linki. The extension keeps nothing else.
import { agreed, allow, asksForAddress, choose, host, hostIn } from "./address.js";

const find = id => document.getElementById(id);
async function show() {
  const own = await host(), on = await agreed();
  find("address").textContent = own ?? "";
  find("at").hidden = own === null;
  find("choose").hidden = !asksForAddress || on;
  if (asksForAddress && own && !find("linki").value) find("linki").value = `https://${own}`;
  find("state").textContent = on ? "The extension is on. You can close this tab and go back to Linki." : "The extension is off. It reads nothing until you turn it on.";
  find("on").hidden = on;
  find("off").hidden = !on;
}
find("on").addEventListener("click", async () => {
  find("problem").textContent = "";
  if (asksForAddress) {
    const chosen = hostIn(find("linki").value);
    if (!chosen) { find("problem").textContent = "Enter the address of your Linki, for example https://linki.example.com. It starts with https and has no port."; return find("linki").focus(); }
    // Chrome accepts this question only straight after the click, so nothing may come before it.
    if (!await allow(chosen).catch(() => false)) { find("problem").textContent = "Chrome was not allowed to use this address, so the extension stays off."; return; }
    await choose(chosen);
  }
  await chrome.storage.local.set({ agreed: await host() });
  await show();
  find("off").focus();
});
find("linki").addEventListener("keydown", event => { if (event.key === "Enter") find("on").click(); });
find("off").addEventListener("click", async () => { await chrome.storage.local.remove("agreed"); await show(); find("on").focus(); });
await show();
