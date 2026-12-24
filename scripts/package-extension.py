#!/usr/bin/env python3
"""Packs the browser extension. The same source always gives the same bytes.

Usage: python3 scripts/package-extension.py [output folder] [--host linki.example.com]

--host makes the packages for one organisation's own Linki. Exactly that host is allowed, over HTTPS and under
/leadops/linki. Patterns, ports, plain addresses and LinkedIn itself are refused. Without it the internal host stays.

Two packages come out:
  linki-extension-<version>.zip   everything, including the part that reads LinkedIn
  linki-companion-<version>.zip   the panel only: no access to LinkedIn, nothing that reads it
"""
import argparse, hashlib, json, pathlib, re, sys, zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
FULL, COMPANION = ROOT / "extension", ROOT / "extension-companion"
ICONS = ["icons/128.png", "icons/16.png", "icons/32.png", "icons/48.png"]
PANEL = ["popup.html", "popup.js"]
READER = ["background.js", "linki.js", "welcome.html", "welcome.js"]

for folder, expected in ((FULL, ICONS + PANEL + READER + ["manifest.json"]), (COMPANION, ["manifest.json"])):
    found = {p.relative_to(folder).as_posix() for p in folder.rglob("*") if p.is_file() and p.name != ".DS_Store"}
    if found != set(expected):
        sys.exit(f"The {folder.name} folder holds other files than expected: {sorted(found ^ set(expected))}")
INTERNAL = "openenrich-staging.dxbmark.com"
args = argparse.ArgumentParser(add_help=False)
args.add_argument("out", nargs="?", default=str(ROOT / "dist"))
args.add_argument("--host", default=INTERNAL)
args = args.parse_args()
LABEL = r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?"
if len(args.host) > 253 or not re.fullmatch(rf"(?:{LABEL}\.)+[a-z][a-z0-9-]{{0,61}}[a-z0-9]", args.host) or re.search(r"(?:^|\.)linkedin\.com$", args.host):
    sys.exit("Give one full host name in small letters, for example linki.example.com. Patterns, ports and addresses are not accepted.")
out = pathlib.Path(args.out)
out.mkdir(parents=True, exist_ok=True)
for name, folder, files in (("linki-extension", FULL, ICONS + PANEL + READER), ("linki-companion", COMPANION, ICONS + PANEL)):
    version = json.loads((folder / "manifest.json").read_text())["version"]
    target = out / f"{name}-{version}{'' if args.host == INTERNAL else '-' + args.host}.zip"
    with zipfile.ZipFile(target, "w", zipfile.ZIP_STORED) as archive:
        for path in sorted(files + ["manifest.json"]):
            entry = zipfile.ZipInfo(path, (1980, 1, 1, 0, 0, 0))
            entry.create_system, entry.external_attr = 3, 0o100644 << 16
            content = ((folder if path == "manifest.json" else FULL) / path).read_bytes()
            # The address stands in the manifest only. Every other file reads it from there.
            if path == "manifest.json":
                content = content.replace(INTERNAL.encode(), args.host.encode())
            elif INTERNAL.encode() in content:
                sys.exit(f"{path} names the internal address. It belongs in the manifest only.")
            archive.writestr(entry, content)
    digest = hashlib.sha256(target.read_bytes()).hexdigest()
    (out / f"{target.name}.sha256").write_text(f"{digest}  {target.name}\n")
    print(f"{digest}  {target}")
