# What a Linki server may do

The screens and the permissions are decided separately. `LINKI_PILOT` chooses the simplified screens. The variables below decide what the server does, and they are checked on the server for every request and by the background worker.

| Variable | When it says exactly `enabled` | When it is missing or says anything else |
|---|---|---|
| `LINKI_SENDING` | Campaigns, single messages, replies and mailbox tests may send | Nothing is sent. Campaigns cannot start, and unfinished ones are paused at the next start |
| `LINKI_PROVIDERS` | Outside data providers may be asked when somebody presses their button | No provider is asked, even when a key is saved |
| `LINKI_ENRICH_EVERYONE` | The email finder accepts every contact, 100 in one job | Only the contacts in `LINKI_ENRICH_APPROVED` |
| `LINKI_LINKEDIN_AUTOMATION` | The operator may read lists through the extension in their own browser | No reads |
| `LINKI_LINKEDIN_SERVER` | LinkedIn sessions on the server | Off. The extension does not need it |

`LINKI_ENRICH_APPROVED` holds contact IDs separated by commas: at most 100, and 25 in one job. With `LINKI_PILOT=enabled` it is exactly three contacts, and sending, providers and the open email finder stay off whatever their variables say.

A server that was running without these variables becomes restricted when it is updated. To keep an open server open, set the three variables in the same change as the update.

## Safe starting point

```
LINKI_DEPLOYMENT_PROFILE=normal
LINKI_LINKEDIN_AUTOMATION=enabled
LINKI_ENRICH_APPROVED=<contact IDs of the approved group>
```

Leave the other variables out. Check afterwards that Setup reports sending as off, that a contact outside the group is refused, and that no campaign is active.

## What still leaves the server

In the normal profile Linki asks Docker Hub for the latest version when it starts and every 12 hours. It sends no data about the installation. The email finder reads public company websites only while somebody's lookup is running.

## Mailbox

Sending and reply detection need both directions:

- Submission with TLS to the provider's own host, port 465 or 587, whichever the provider documents. IMAP with TLS on port 993. Port 25 is never needed.
- Allow those destinations for the Linki container only, not for the whole network.
- Sign in with what the provider requires: an app password or OAuth. Use a mailbox of its own, not a person's main account.
- Certificates are checked. A certificate that does not match stops the connection.
- `LINKI_SENDING=enabled` comes last, after the mailbox test has passed.

## Moving the gateway to a new version without a gap

The gateway is the first program behind the public address. Replacing its container in place makes the address unavailable until the new one is ready.

1. Start the new gateway next to the old one, under another name and with the same read-only configuration. It has no public route yet.
2. Wait until its health check passes three times in a row. Then ask it, from inside the network, for the sign-in page, a list page, one file and one API answer without a session. Expect 200, 200 or the sign-in redirect, 200 and 401.
3. Point the route to the new gateway. The old one keeps running.
4. Ask the public address once a second for two minutes. On any 5xx answer, or on a slower median than before by more than half, point the route back to the old gateway. Nothing has to be started for that.
5. Stop the old gateway after a day without problems. Keep its image and configuration until the next change has passed.

Both gateways must share the bridge socket directory read-only, and must not write state. A gateway that keeps sign-in sessions in memory asks people to sign in once more after step 3.
