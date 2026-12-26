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
node scripts/account-link.mjs owner                  # for the customer
node scripts/account-link.mjs admin --owner-agreed   # for development and maintenance
node scripts/account-link.mjs list                   # who can sign in
node scripts/account-link.mjs cancel                 # makes every open link useless
node scripts/account-link.mjs sign-out <address>     # ends every sign-in of one account
```

The first two print a link that works once and for 24 hours. A new link for the same role makes the earlier one useless. Send it to
that person only. They choose their own address and password; nobody else sees or sets it. An address that already has the same
role gets the new password. Only a fingerprint of the code is stored, and the code stands behind the `#`, so it does not reach a
server log.

### When a sign-in ends

A new password, whether changed in Settings or replaced with a link, ends every other sign-in of that account at once. So does
removing the account. A sign-in that is not used ends after 30 days.

### On the customer's own server

Use `integrations/customer-install`. It starts with an empty database and a new key, checks that nothing of another server is in
it, and prints one owner link for the customer. It creates no account and no administrator.

An `admin` account gives DXBMARK lasting access to everything on that server. Make one only after the customer has agreed to it in
writing. The command asks for `--owner-agreed` for that reason, and Settings, General shows the account to the customer.

`AUTH_PASSWORD` lets anybody who knows it create an owner. The installation does not set it, and it should stay that way.

## Video guides

The films are not in the repository. Linki reads them from `guides` beside the database (`/data/guides` in the container), or from
`LINKI_GUIDES_DIR`. For each film in `lib/guide-films.json` it looks for `<id>.mp4` and `<id>.jpg`. A film that is not there is not
shown. The files are sent only to people who are signed in, in parts of up to 2 MB.
