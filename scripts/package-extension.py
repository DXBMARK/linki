#!/usr/bin/env python3
"""Packs the browser extension for the Chrome Web Store. The same source always gives the same bytes.

Usage: python3 scripts/package-extension.py [output folder]
"""
import hashlib, json, pathlib, sys, zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
SOURCE = ROOT / "extension"
FILES = ["background.js", "icons/128.png", "icons/16.png", "icons/32.png", "icons/48.png", "linki.js", "manifest.json", "welcome.html", "welcome.js"]

found = sorted(p.relative_to(SOURCE).as_posix() for p in SOURCE.rglob("*") if p.is_file() and p.name != ".DS_Store")
if found != FILES:
    sys.exit(f"The extension folder holds other files than expected: {sorted(set(found) ^ set(FILES))}")
version = json.loads((SOURCE / "manifest.json").read_text())["version"]
folder = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else ROOT / "dist")
folder.mkdir(parents=True, exist_ok=True)
target = folder / f"linki-extension-{version}.zip"
with zipfile.ZipFile(target, "w", zipfile.ZIP_STORED) as archive:
    for name in FILES:
        entry = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
        entry.create_system, entry.external_attr = 3, 0o100644 << 16
        archive.writestr(entry, (SOURCE / name).read_bytes())
digest = hashlib.sha256(target.read_bytes()).hexdigest()
(folder / f"{target.name}.sha256").write_text(f"{digest}  {target.name}\n")
print(f"{digest}  {target}")
