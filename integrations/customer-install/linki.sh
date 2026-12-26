#!/bin/sh
# Linki on the customer's own server.
#
#   ./linki.sh install https://linki.example.com IMAGE [--https]   new installation. Prints the link for the first owner
#   ./linki.sh owner-link                                          another owner, or a forgotten password
#   ./linki.sh status                                              who can sign in, and what is stored, as counts
#   ./linki.sh backup                                              data and key, into ./backups
#   ./linki.sh upgrade IMAGE                                       makes a backup, then changes the version. Accounts and data stay
#   ./linki.sh films FOLDER                                        puts the video guides into Linki
#
# It never creates an account, a password or an administrator. The first person chooses their own address and password.
set -eu
cd "$(dirname "$0")"
umask 077
say() { printf '%s\n' "$*"; }
stop() { say "$*" >&2; exit 1; }
value() { sed -n "s/^$1=//p" .env | head -n 1; }
running() { docker compose exec -T linki "$@"; }
installed() { [ -f .env ] || stop "Linki is not installed in this folder. Start with: ./linki.sh install"; }
start() { docker compose up -d --wait --wait-timeout 180; }
docker compose version >/dev/null 2>&1 || stop "This needs Docker with Compose."

# The person who installs sees the link once, here. It is written nowhere.
owner_link() {
  say "" "Send this to the person who owns this Linki. It works once, for 24 hours. They choose their own address and password:" ""
  running node scripts/account-link.mjs owner
  say ""
}
backup() {
  mkdir -p backups; name="linki-$(date -u +%Y%m%dT%H%M%SZ)"
  docker compose stop linki >/dev/null 2>&1
  # Linki goes on whatever happens to the copy.
  if docker compose run --rm -T --no-deps --entrypoint tar linki -C /data -czf - . > "backups/$name.tar.gz"; then ok=1; else ok=0; fi
  cp .env "backups/$name.env"; start >/dev/null 2>&1 || ok=0
  [ "$ok" = 1 ] && gzip -t "backups/$name.tar.gz" || stop "The backup did not work. Nothing was changed."
  say "Backup: backups/$name.tar.gz, and its key backups/$name.env. Keep the two apart: together they open every saved password."
}

case "${1:-}" in
install)
  address=${2:-}; image=${3:-}
  [ -f .env ] && stop "Linki is already installed in this folder. Its key is in .env. To change the version: ./linki.sh upgrade IMAGE"
  case "$address" in https://*|http://localhost*|http://127.0.0.1*) ;; *) stop "Give the address people will use, beginning with https://" ;; esac
  host=${address#*://}; case "$host" in ""|*/*|*[!A-Za-z0-9.:-]*) stop "Give the address without a path, such as https://linki.example.com" ;; esac
  [ -n "$image" ] || stop "Say which version to install: ./linki.sh install $address IMAGE"
  project=${LINKI_PROJECT:-linki}
  # Data without its key cannot be read, and a new key beside old data would hide that.
  docker volume inspect "${project}_data" >/dev/null 2>&1 && stop "There is already data of a Linki on this server (volume ${project}_data), but no .env with its key here. Put that .env back, or ask for help. Nothing was changed."
  secret=$(od -An -tx1 -N32 /dev/urandom | tr -d ' \n'); [ ${#secret} = 64 ] || stop "This server could not make a random key."
  cat > .env <<SETTINGS
# Made by linki.sh. Keep this file: without its key the saved mailbox passwords cannot be read. Show it to nobody.
LINKI_PROJECT=$project
LINKI_IMAGE=$image
LINKI_PORT=${LINKI_PORT:-3456}
LINKI_DOMAIN=${host%%:*}
NEXTAUTH_URL=$address/leadops/linki/api/auth
NEXTAUTH_SECRET=$secret
# What this server may do. Each works only while it says enabled. Every one still needs a person who asks for it.
LINKI_SENDING=enabled
LINKI_LINKEDIN_AUTOMATION=enabled
LINKI_ENRICH_EVERYONE=enabled
LINKI_PROVIDERS=enabled
# The email finder, the results database and the LinkedIn identity check, if this server has them. See README.md
#LINKI_OPENENRICH_URL=
#LINKI_OPENENRICH_TOKEN=
SETTINGS
  [ "${4:-}" = --https ] && say "COMPOSE_PROFILES=https" >> .env
  start || stop "Linki did not start. See: docker compose logs linki"
  running node scripts/install-check.mjs --new || stop "Stopped: a new installation must be empty. Nobody was given access."
  owner_link ;;
owner-link) installed; owner_link ;;
status) installed; running node scripts/account-link.mjs list; running node scripts/install-check.mjs ;;
backup) installed; backup ;;
upgrade)
  installed; image=${2:-}; [ -n "$image" ] || stop "Say which version: ./linki.sh upgrade IMAGE"
  old=$(value LINKI_IMAGE); before=$(running node scripts/account-link.mjs list | grep -v '^Open links'); backup
  use() { sed "s|^LINKI_IMAGE=.*|LINKI_IMAGE=$1|" .env > .env.new && mv .env.new .env; }
  use "$image"
  if ! start; then use "$old"; start || true; stop "The new version did not start, so the old one is back. The backup is in ./backups."; fi
  [ "$(running node scripts/account-link.mjs list | grep -v '^Open links')" = "$before" ] || stop "The accounts are not the same as before. Look at: ./linki.sh status"
  say "Linki now runs $image. The accounts are the same as before." ;;
films)
  installed; [ -d "${2:-}" ] || stop "Say in which folder the films are: ./linki.sh films FOLDER"
  tar -C "$2" -cf - . | running sh -c 'mkdir -p /data/guides && tar -C /data/guides -xf - && ls /data/guides | grep -c "\.mp4$"' ;;
*) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
