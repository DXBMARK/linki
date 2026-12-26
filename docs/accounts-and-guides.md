# Accounts and video guides

## Who can sign in

Everyone who can sign in has full access. There are two kinds of account:

| Role | For | Protection |
|---|---|---|
| `admin` | Development and maintenance | The database itself refuses to delete, rename or demote it, and refuses to create one without a setup link |
| `owner` | The customer | None beyond the sign-in |

Settings, General lists every account, so that no access is hidden from anybody.

### Create an account or replace a forgotten password

Run this on the server, inside the Linki container:

```sh
node scripts/account-link.mjs admin   # or: owner
```

It prints a link that works once and for 24 hours. Send it to that person only. They choose their own address and password; nobody
else sees or sets it. An address that already has the same role gets the new password. Only a fingerprint of the code is stored, and
the code stands behind the `#`, so it does not reach a server log.

### On the customer's own server

1. Install and start Linki.
2. Make an `admin` link for DXBMARK and an `owner` link for the customer.
3. Each person opens their own link and signs in.
4. Remove `AUTH_PASSWORD` from the settings if nobody else should be able to sign up. Setup links keep working without it.

## Video guides

The films are not in the repository. Linki reads them from `guides` beside the database (`/data/guides` in the container), or from
`LINKI_GUIDES_DIR`. For each film in `lib/guide-films.json` it looks for `<id>.mp4` and `<id>.jpg`. A film that is not there is not
shown. The files are sent only to people who are signed in, in parts of up to 2 MB.
