# Linki on the customer's own server

Everything here runs on a Linux server with Docker and Compose. The customer needs a name for Linki, such as
`linki.example.com`, that points to the server.

## Install

```sh
./linki.sh install https://linki.example.com IMAGE --https
```

`IMAGE` is the version DXBMARK delivered, with its digest. With `--https` the server fetches and renews its own certificate, and
needs ports 80 and 443. Leave it out when another web server already does this, and let that one pass
`https://linki.example.com` on to `127.0.0.1:3456`. The pages are under `/leadops/linki`.

At the end it prints one link. Send it to the person who owns this Linki. They open it, enter their own official address and a
password of at least 12 characters, and are signed in as **Owner, full access**. Nobody else sees the password.

A new installation starts empty. It makes its own key, and it stops when it finds any account, mailbox, service key or contact
from somewhere else. It creates no administrator and no default account.

### The browser extension

Nothing has to be packed for a customer. After signing in, the customer opens **Setup** and chooses **Download**. Linki hands out
the extension made for the address it was installed under, with the steps and the SHA-256 checksum next to it. **Settings,
Integrations** shows the same, and says when a newer version is waiting.

A Linki under an address without HTTPS, or with a port, hands out the version for any address instead. That one asks for the
address of Linki when it is turned on, and works only with an HTTPS address. It is also on
[GitHub](https://github.com/DXBMARK/linki/releases).

## Afterwards

| To | Run |
|---|---|
| Let another owner in, or replace a forgotten password | `./linki.sh owner-link` |
| See who can sign in, and what is stored, as counts | `./linki.sh status` |
| Make a backup | `./linki.sh backup` |
| Change the version. It makes a backup first, and goes back by itself if the new version does not start | `./linki.sh upgrade IMAGE` |
| Put the video guides under Help | `./linki.sh films FOLDER` |

`.env` holds the key of this Linki. Saved mailbox passwords cannot be read without it. Keep it with the backups, but not in the
same place, and give it to nobody.

## Put a backup back

```sh
docker compose down
cp backups/linki-DATE.env .env
docker volume create linki_data
docker run --rm -i --user 0 --entrypoint tar -v linki_data:/data IMAGE -C /data -xzpf - < backups/linki-DATE.tar.gz
docker compose up -d --wait
```

Remove the damaged volume first if there is one, and only when the backup has been checked: `gzip -t backups/linki-DATE.tar.gz`.

## What Linki may do here

`.env` says it line by line, and each line works only while it says `enabled`:

| Line | Allows |
|---|---|
| `LINKI_SENDING` | Campaigns, replies and mailbox tests |
| `LINKI_LINKEDIN_AUTOMATION` | Reading lists through the extension in the customer's own browser |
| `LINKI_ENRICH_EVERYONE` | The email finder for every contact. It needs OpenEnrich on this server |
| `LINKI_PROVIDERS` | Apollo.io, with the customer's own key. Linki asks it only when somebody presses a button, never by itself |

After a change: `docker compose up -d --wait`.

## Mail

The mail server's name in Settings, Email must be on its certificate. Linki tells the server which
name it wants, as shared hosting needs, and never signs in to a server whose certificate does not match.
