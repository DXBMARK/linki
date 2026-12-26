#!/usr/bin/env python3
"""Packs the browser extension. The same source always gives the same bytes.

Usage: python3 scripts/package-extension.py [output folder] [--host linki.example.com]

Without --host one package comes out, for any address. The person enters the address of their Linki once, and Chrome asks them
to allow that one address. This is the package of the GitHub release:
  linki-extension-<version>.zip

With --host both packages are made for one organisation's own Linki. Exactly that host is allowed, over HTTPS and under
/leadops/linki. Patterns, ports, plain addresses and LinkedIn itself are refused. Linki makes the first one by itself for its own
address (lib/extension-package.ts), byte for byte the same:
  linki-extension-<version>-<host>.zip   everything, including the part that reads LinkedIn
  linki-companion-<version>-<host>.zip   the panel only: no access to LinkedIn, nothing that reads it
"""
import argparse, hashlib, json, pathlib, re, sys, zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
FULL, COMPANION = ROOT / "extension", ROOT / "extension-companion"
ICONS = ["icons/128.png", "icons/16.png", "icons/32.png", "icons/48.png"]
PANEL = ["address.js", "popup.html", "popup.js"]
READER = ["background.js", "linki.js", "welcome.html", "welcome.js"]

for folder, expected in ((FULL, ICONS + PANEL + READER + ["identity.pub.pem", "manifest.json"]), (COMPANION, ["address.js", "identity.pub.pem", "manifest.json"])):
    found = {p.relative_to(folder).as_posix() for p in folder.rglob("*") if p.is_file() and p.name != ".DS_Store"}
    if found != set(expected):
        sys.exit(f"The {folder.name} folder holds other files than expected: {sorted(found ^ set(expected))}")
args = argparse.ArgumentParser(add_help=False)
args.add_argument("out", nargs="?", default=str(ROOT / "dist"))
args.add_argument("--host")
args = args.parse_args()
LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
if args.host is not None and (len(args.host) > 253 or not re.fullmatch(rf"(?:{LABEL}\.)+[a-z][a-z0-9-]{{0,61}}[a-z0-9]", args.host) or re.search(r"(?:^|\.)linkedin\.com$", args.host)):
    sys.exit("Give one full host name in small letters, for example linki.example.com. Patterns, ports and addresses are not accepted.")


def manifest_for(folder, host):
    """The manifest with the identity of the extension, as it is or bound to one host. The address stands in the manifest only."""
    source = {}
    for key, value in json.loads((folder / "manifest.json").read_text()).items():
        source[key] = value
        if key == "version":  # the public half of the identity: Chrome knows a newer package by it. There is no private half to keep
            source["key"] = "".join((folder / "identity.pub.pem").read_text().splitlines()[1:-1])
    if host is None:
        return source
    bound = {key: value + [f"https://{host}/*"] if key == "host_permissions" else value for key, value in source.items() if key != "optional_host_permissions"}
    if folder == FULL:
        page = f"https://{host}/leadops/linki"
        bound["content_scripts"] = [{"matches": [page, f"{page}?*", f"{page}/*"], "js": ["linki.js"], "run_at": "document_start"}]
    return bound


out = pathlib.Path(args.out)
out.mkdir(parents=True, exist_ok=True)
packages = [("linki-extension", FULL, ICONS + PANEL + READER)] + ([("linki-companion", COMPANION, ICONS + PANEL)] if args.host else [])
for name, folder, files in packages:
    manifest = manifest_for(folder, args.host)
    target = out / f"{name}-{manifest['version']}{'-' + args.host if args.host else ''}.zip"
    with zipfile.ZipFile(target, "w", zipfile.ZIP_STORED) as archive:
        for path in sorted(files + ["manifest.json"]):
            entry = zipfile.ZipInfo(path, (1980, 1, 1, 0, 0, 0))
            entry.create_system, entry.external_attr = 3, 0o100644 << 16
            own = folder if (folder / path).exists() else FULL
            content = (json.dumps(manifest, indent=2, ensure_ascii=False) + "\n").encode() if path == "manifest.json" else (own / path).read_bytes()
            archive.writestr(entry, content)
    digest = hashlib.sha256(target.read_bytes()).hexdigest()
    (out / f"{target.name}.sha256").write_text(f"{digest}  {target.name}\n")
    print(f"{digest}  {target}")
