# Linki for Sales Navigator 1.5.0

The browser extension that lets Linki read your own Sales Navigator lead lists and account numbers, in your own signed-in browser. This is the full extension, for a Linki at any address. The Linki Companion, a panel that never touches LinkedIn, is another package and is not part of this release.

> **Before you use it.** LinkedIn does not permit extensions that copy data from its pages without its authorisation, and it may restrict or close an account that uses one. LinkedIn has not authorised this extension. Use it only if your organisation knows this and has approved it. It is not LinkedIn's CRM Sync, and it is not affiliated with or endorsed by LinkedIn.

## New in this version
- **Works with any Linki.** You enter the address of your Linki once, and Chrome asks you to allow that one address. Earlier versions were tied to a single server.
- **Updates in place.** From this version on, a newer folder takes the place of the old one and stays turned on.
- Linki itself now offers the download, and shows under **Setup** and **Settings, Integrations** which version you have and whether a newer one is waiting.

## Which file
Signed in to a Linki of this version or later? Download from **Setup** there. That file is already made for your address. Use the file on this page when you want to install the extension first, or when your Linki does not offer it yet.

| File | |
|---|---|
| `linki-extension-1.5.0.zip` | The extension, for any address |
| `linki-extension-1.5.0.zip.sha256` | Its SHA-256 checksum |

To check the file, in the folder with both files: `shasum -a 256 -c linki-extension-1.5.0.zip.sha256` on a Mac, `sha256sum -c linki-extension-1.5.0.zip.sha256` on Linux. On Windows run `certutil -hashfile linki-extension-1.5.0.zip SHA256` and compare.

## Install it
1. Download the ZIP file and open it so that it becomes a folder. Put the folder where it can stay: Chrome reads the extension from it.
2. In Chrome open the menu, then **Extensions**, then **Manage extensions**. Turn on **Developer mode**, at the top right.
3. Choose **Load unpacked** and select the folder.
4. The extension opens its own page. Read it, enter the address of your Linki and choose **Agree and turn on**. Chrome asks whether to allow that address. Choose **Allow**.
5. Open Linki, then **Setup**. The extension is shown there with its version.

Chrome may remind you that the extension comes from outside its store. That notice is Chrome's own, and it is right. On a computer that your organisation manages, Developer mode can be locked. Ask your administrator. No step needs Chrome's developer tools, a password or a LinkedIn cookie.

## Update it
**From 1.4.2 or earlier:** on Chrome's Extensions page choose **Remove** on the old Linki extension, then install this one as above. This is needed once. Your lists and accounts are kept in Linki, not in the extension.

**From 1.5.0 on:** open the new ZIP file, choose **Load unpacked** and select the new folder.

## Works with
| | |
|---|---|
| Chrome | 120 or later, on a computer. Other browsers are not tested |
| Linki | Under `https`, without a port in the address |
| Oldest extension that can still read LinkedIn | 1.4.2 |

## Permissions and privacy
| It asks for | Because |
|---|---|
| `www.linkedin.com` | The pages it reads are there. They are opened only when you start a read |
| The one Linki address you enter | It hands what it read to your Linki, and its panel shows your lists |
| Scripting and storage | To read the rows on the page, and to remember your agreement and the address |

It reads the people on the list you choose (name, job title, company, location, connection degree, profile link) and, from your own account, your profile name and three numbers. It never reads passwords, cookies or messages, never sends anything on LinkedIn, and starts nothing by itself. What it reads goes only to your Linki.
