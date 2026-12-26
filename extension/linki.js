// Runs on Linki pages. Passes requests from the page to the extension and what was read back to the page.
// It never sees or forwards LinkedIn cookies, passwords or tokens.
const PROTOCOL = 2;
const ports = new Map();
const reply = message => window.postMessage({ from: "linki-extension", ...message }, location.origin);

window.addEventListener("message", event => {
  const message = event.data;
  if (event.source !== window || event.origin !== location.origin || message?.from !== "linki-page") return;
  if (message.type === "ping") {
    // An updated extension leaves this script behind without a runtime; stay silent so Linki asks for a reload.
    if (!chrome.runtime?.id) return;
    const ready = { type: "ready", version: chrome.runtime.getManifest().version, protocol: PROTOCOL };
    // Installed is not the same as turned on: until the person has agreed to this Linki, nothing can be read.
    chrome.storage.local.get("agreed").then(({ agreed }) => reply({ ...ready, on: agreed === location.hostname }), () => reply(ready));
    return;
  }
  // A Linki page from before this version.
  if (message.type === "import" || message.type === "stats") return reply({ type: "done", leads: [], total: 0, page: 0, error: "Linki was updated. Reload this page and start again." });
  const { id } = message;
  if (typeof id !== "string") return;
  if (message.type === "answer") return ports.get(id)?.postMessage({ type: "answer", seq: message.seq, ok: message.ok, stop: message.stop, error: message.error });
  if (message.type === "cancel") { ports.get(id)?.disconnect(); ports.delete(id); return; }
  if (message.type !== "start" || ports.has(id)) return;
  const end = error => { if (ports.delete(id)) reply({ type: "done", id, error }); };
  try {
    const port = chrome.runtime.connect({ name: "linki" });
    ports.set(id, port);
    port.onMessage.addListener(answer => {
      if (!ports.has(id)) return;
      if (answer.type === "done") { ports.delete(id); port.disconnect(); }
      reply({ ...answer, id });
    });
    port.onDisconnect.addListener(() => end("The Linki extension stopped. Reload this page and continue."));
    port.postMessage({ type: "start", id, op: message.op, profile: message.profile, url: message.url, start_page: message.start_page });
  } catch {
    ports.set(id, null);
    end("The Linki extension was updated. Reload this page and start again.");
  }
});
