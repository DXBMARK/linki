// The person's decision. It is the only thing the extension keeps.
const find = id => document.getElementById(id);
find("address").textContent = new URL(chrome.runtime.getManifest().content_scripts[0].matches[0]).host;
const show = agreed => {
  find("state").textContent = agreed ? "The extension is on. You can close this tab and go back to Linki." : "The extension is off. It reads nothing until you turn it on.";
  find("on").hidden = agreed;
  find("off").hidden = !agreed;
};
find("on").addEventListener("click", async () => { await chrome.storage.local.set({ agreed: true }); show(true); find("off").focus(); });
find("off").addEventListener("click", async () => { await chrome.storage.local.remove("agreed"); show(false); find("on").focus(); });
chrome.storage.local.get("agreed").then(({ agreed }) => show(agreed === true));
