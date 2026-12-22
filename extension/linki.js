// Runs on Linki pages. Passes import requests from the page to the extension and progress back.
// It never sees or forwards LinkedIn cookies, passwords or tokens.
const reply = message => window.postMessage({ from: "linki-extension", ...message }, location.origin);

window.addEventListener("message", event => {
  if (event.source !== window || event.origin !== location.origin || event.data?.from !== "linki-page") return;
  if (event.data.type === "ping") {
    // An updated extension leaves this script behind without a runtime; stay silent so Linki asks for a reload.
    if (chrome.runtime?.id) reply({ type: "ready", version: chrome.runtime.getManifest().version });
    return;
  }
  if (event.data.type !== "import") return;
  let finished = false;
  try {
    const port = chrome.runtime.connect({ name: "import" });
    port.onMessage.addListener(message => {
      finished = message.type === "done";
      reply(message);
      if (finished) port.disconnect();
    });
    port.onDisconnect.addListener(() => {
      if (!finished) reply({ type: "done", leads: [], total: 0, page: 0, error: "The Linki extension stopped. Reload this page and start the import again." });
    });
    port.postMessage({ url: event.data.url, limit: event.data.limit });
  } catch {
    reply({ type: "done", leads: [], total: 0, page: 0, error: "The Linki extension was updated. Reload this page and start the import again." });
  }
});
