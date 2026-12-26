# Chrome Web Store readiness

Checked on 24 December 2026 against the pages linked below. The version was brought up to date on 26 December 2026. Nothing has been submitted.

| Package | What it does | Verdict |
|---|---|---|
| Linki for Sales Navigator 1.5.0 | The panel, and reading a lead list, relationships and account numbers from the user's own LinkedIn tab | **Do not submit** without LinkedIn's written authorisation |
| Linki Companion 1.5.0 | The panel only. It asks the organisation's Linki and nothing else | **Can be prepared for submission.** Four steps by the owner remain |

`python3 scripts/package-extension.py --host linki.example.com` builds both for one address, and without `--host` only the full extension, for any address. The same source always gives the same bytes and SHA-256.

## Google's conditions
| Condition ([program policies](https://developer.chrome.com/docs/webstore/program-policies/policies)) | Linki for Sales Navigator | Linki Companion |
|---|---|---|
| One clear purpose | Met | Met |
| Narrowest permissions | Met: `scripting`, `storage`, LinkedIn, and one Linki address that the person enters and Chrome asks about | Met: the Linki address only |
| No help with unauthorised access to a website's content | **Not met.** LinkedIn's agreement forbids add-ons that copy its pages | Met: no access to LinkedIn |
| Data use disclosed and limited to the purpose | Met: its page asks before the first read | Met: it shows names of lists and accounts, and keeps nothing |
| Works and gives value by itself | Met | At risk: a panel that mainly links to a service can be refused. It shows live state, but a reviewer decides |
| Privacy policy at a public address | Draft, owner to publish | Draft, owner to publish |
| No suggestion of endorsement | Met: "Not affiliated with or endorsed by LinkedIn" | Met |
| 2-Step Verification on the developer account | Owner | Owner |

[Private and unlisted items go through the same review](https://developer.chrome.com/docs/webstore/cws-dashboard-distribution) under the same policies as public ones. Private visibility does not avoid the third condition.

## LinkedIn's conditions
- [User Agreement, section 8.2](https://www.linkedin.com/legal/user-agreement), items 2 and 13: no software, scripts or browser add-ons that scrape or copy the service, and no unauthorised automated access. Section 3.4: LinkedIn may restrict, suspend or close the account.
- [Prohibited software and extensions](https://www.linkedin.com/help/linkedin/answer/a1341387) says the same for extensions by name.
- The consent of the user or the client does not replace LinkedIn's authorisation.

## Steps by the owner for the Companion
1. The organisation that runs Linki registers the developer account, turns on 2-Step Verification and accepts Google's terms.
2. The privacy policy and a support page are completed and published.
3. The package is built for the address of the client's own installation: `--host`. For the first upload the line `key` comes out of its `manifest.json`: as far as we know the store refuses it and gives the item an identity of its own. Check the store's current rules then. A copy that was loaded from a folder has another identity and is removed first.
4. A demo operator with invented data is prepared for the reviewer.

## Until then
Each Linki hands out the extension under **Setup**. It is loaded from a folder on the operator's own computer. Chrome shows its usual notice for this, and Chrome's checks are not bypassed.
