# Chrome Web Store listing: Linki for Sales Navigator 1.5.0

**Status: prepared, not submitted.** See [Before submitting](#before-submitting) and the [readiness review](readiness.md), which also covers the Linki Companion package.

| Field | Value |
|---|---|
| Name | Linki for Sales Navigator |
| Category | Workflow and planning |
| Language | English (United Kingdom) |
| Visibility | Private, trusted testers only |
| Package | `python3 scripts/package-extension.py` writes `dist/linki-extension-1.5.0.zip`, for any address, and its SHA-256. With `--host linki.example.com` it writes the extension and the companion for that address only |
| Icon | `extension/icons/128.png` |
| Screenshots | 1280 x 800, taken from the test application with invented people: `SCREENSHOTS=<folder> node tests/extension-import-app.mjs` |
| Privacy policy, support page | To be published by DXBMARK. Draft: [privacy-policy.md](privacy-policy.md) |

## Short description
Lets Linki import your Sales Navigator lead lists and sync your account numbers through your own signed-in LinkedIn tab.

## Full description
For teams that already use Linki.

Choose a Sales Navigator lead list in Linki and start the import. The extension opens the list in a new tab of your own browser, reads the people on it and hands them to your organisation's Linki. It can also bring in your number of connections, sent invitations and profile viewers.

- It works only after you agree on its own page, and only when you start a read.
- It checks which LinkedIn account is signed in before and after each read, and discards what it read if the account changed.
- If a read is interrupted, it continues from the last page that was checked.
- It never sends messages or invitations, and never reads passwords, cookies or messages.

LinkedIn does not permit extensions that copy data from its pages without its authorisation, and may restrict or close an account that uses one. LinkedIn has not authorised this extension. Use it only if your organisation knows this and has approved it. Not affiliated with or endorsed by LinkedIn.

## Privacy practices tab
**Single purpose.** Bring a lead list and account numbers that the user chooses from their own LinkedIn account into their organisation's Linki.

| Permission | Why it is needed |
|---|---|
| `scripting` | Reads the rows and the numbers on the LinkedIn page that the extension opened for the user |
| `storage` | Remembers whether the user agreed, and the address of their Linki. Nothing else is stored |
| `https://www.linkedin.com/*` | The pages that are read are on this site. They are opened only when the user starts a read |
| The Linki address, optional | Every organisation runs Linki under its own address. The user enters it, and Chrome asks to allow that one address and no other. The panel asks it for your lists and the state of the latest jobs |
| Page script on the Linki address | Passes the user's request from Linki to the extension, and the result back. It is registered for that address only |

**Remote code.** None. All code is in the package.

**Data collected.** Personally identifiable information (names, job titles, companies, locations and profile links) and website content. Not collected: health, financial, authentication, personal communications, precise location, web history, user activity.

**Certifications.** The data is not sold, not used for anything unrelated to the single purpose, and not used for creditworthiness or lending.

## Notes for the reviewer
1. Install the extension. Its page opens. Enter the Linki address, choose **Agree and turn on** and allow the address when Chrome asks.
2. Open the Linki address and sign in with the demo operator. **[Account to be created by DXBMARK and entered in the dashboard only, never in this file.]** It holds invented people.
3. Open **Setup**. The extension is shown as up to date.
4. Importing needs a LinkedIn account with Sales Navigator. The screenshots show the result with invented data.

## Release notes 1.5.0
See [the release text](release-1.5.0.md).

## Release notes 1.4.2
- The linked account is recognised again after LinkedIn changed the address of the own profile page. Reading a list and the account's numbers works as before.

## Release notes 1.4.1
- Setup in Linki says when the extension is installed but not turned on yet.
- The panel no longer stays on "Checking…" in a workspace without lists.

## Release notes 1.4.0
- A panel behind the icon shows the list, the linked account, the latest job and what can be done next. An action that is not possible says why.
- The extension's page says plainly that LinkedIn has not authorised it.

## Release notes 1.3.0
- The extension explains what it reads and asks for agreement before the first read. It can be turned off on the same page.
- New icons.

## Before submitting
The line `key` in the packed `manifest.json`, from `identity.pub.pem`, keeps the identity of a copy loaded from a folder. The store gives its own, so take the line out for the first upload.

Each of these stops the submission:

1. **LinkedIn's agreement.** The LinkedIn User Agreement forbids browser extensions that scrape its services or copy profiles. The client's consent does not change that. The Chrome Web Store also refuses extensions that give unauthorised access to a website's content. Submit only with LinkedIn's written permission or an approved LinkedIn API.
2. **Linki's licence.** It does not allow running Linki for third parties. Testers must belong to the organisation that runs it. See [the licence review](../license-and-distribution-review.md).
3. **Publisher.** The DXBMARK developer account, its verified contact address, and the acceptance of Google's terms need the account owner.
4. **Privacy policy and support page.** Completed and published.

Until then each Linki hands out the extension for its own address, under **Setup**, and the version for any address is on [GitHub](https://github.com/DXBMARK/linki/releases). It is loaded from a folder on the operator's own computer. Chrome shows its usual notice for this. Chrome's checks must not be bypassed.
