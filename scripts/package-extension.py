#!/usr/bin/env python3
"""Packs the browser extension. The same source always gives the same bytes.

Usage: python3 scripts/package-extension.py [output folder]

Two packages come out:
  linki-extension-<version>.zip   everything, including the part that reads LinkedIn
  linki-companion-<version>.zip   the panel only: no access to LinkedIn, nothing that reads it
"""
import hashlib, json, pathlib, sys, zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
FULL, COMPANION = ROOT / "extension", ROOT / "extension-companion"
ICONS = ["icons/128.png", "icons/16.png", "icons/32.png", "icons/48.png"]
PANEL = ["popup.html", "popup.js"]
READER = ["background.js", "linki.js", "welcome.html", "welcome.js"]

for folder, expected in ((FULL, ICONS + PANEL + READER + ["manifest.json"]), (COMPANION, ["manifest.json"])):
    found = {p.relative_to(folder).as_posix() for p in folder.rglob("*") if p.is_file() and p.name != ".DS_Store"}
    if found != set(expected):
        sys.exit(f"The {folder.name} folder holds other files than expected: {sorted(found ^ set(expected))}")
out = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else ROOT / "dist")
out.mkdir(parents=True, exist_ok=True)
for name, folder, files in (("linki-extension", FULL, ICONS + PANEL + READER), ("linki-companion", COMPANION, ICONS + PANEL)):
    version = json.loads((folder / "manifest.json").read_text())["version"]
    target = out / f"{name}-{version}.zip"
    with zipfile.ZipFile(target, "w", zipfile.ZIP_STORED) as archive:
        for path in sorted(files + ["manifest.json"]):
            entry = zipfile.ZipInfo(path, (1980, 1, 1, 0, 0, 0))
            entry.create_system, entry.external_attr = 3, 0o100644 << 16
            archive.writestr(entry, ((folder if path == "manifest.json" else FULL) / path).read_bytes())
    digest = hashlib.sha256(target.read_bytes()).hexdigest()
    (out / f"{target.name}.sha256").write_text(f"{digest}  {target.name}\n")
    print(f"{digest}  {target}")
