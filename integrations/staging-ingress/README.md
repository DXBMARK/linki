# Staging proxy

| File | Use |
|---|---|
| `ne010-linki-bridge.cjs` | **Running.** The exact bytes that the staging deployment carries, in the private proxy and in the gateway in front of it. The deployment record keeps its SHA-256 |
| `native-start.cjs` | **Running.** Starts Linki inside its container with the key from the data volume. Carried in the Compose definition like the bridge |
| `private-linki-proxy.cjs` | Not running. The earlier proxy for Cloudflare Access, kept with its test |

The deployment keeps the source inside its own Compose definition, so a restart or a redeploy uses the same bytes. To change the proxy: change this file, run `node --test tests/staging-proxy.test.mjs`, then deploy these bytes. Do not edit the deployment by hand.

What a caller sees while Linki is away: a page says that Linki is starting and tries again after 5 seconds. A program gets status 503 and JSON. `retryable: true` means a read that may be repeated. `outcome: "unknown"` means that a change may have been made: look first, then decide. The proxy never repeats a request.

One request may wait 18 seconds for the first answer. Longer work runs as a job on the server, and the page asks for its state.
