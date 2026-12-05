"""Verify exact Docker save OCI archive, config identity and referenced blobs.
CI only: no archive extraction, secret values, registry publishing or deployment.
"""
import hashlib
import json
import sys
import tarfile
from pathlib import Path

archive, expected_id, revision, version, output = sys.argv[1:]
def digest_stream(stream):
    h = hashlib.sha256()
    for chunk in iter(lambda: stream.read(1024 * 1024), b""):
        h.update(chunk)
    return "sha256:" + h.hexdigest()

with tarfile.open(archive, "r:*") as t:
    names = {m.name.lstrip("./"): m for m in t.getmembers() if m.isfile()}
    def member(name):
        if name not in names:
            raise ValueError("required archive member missing: " + name)
        return names[name]
    def read_json(name):
        return json.load(t.extractfile(member(name)))
    def check(desc, parse=False):
        digest = desc["digest"]
        if not digest.startswith("sha256:") or len(digest) != 71:
            raise ValueError("unexpected OCI digest")
        name = "blobs/sha256/" + digest.split(":", 1)[1]
        m = member(name)
        if "size" in desc and m.size != desc["size"]:
            raise ValueError("OCI descriptor size mismatch")
        with t.extractfile(m) as f:
            if digest_stream(f) != digest:
                raise ValueError("OCI descriptor digest mismatch")
        return read_json(name) if parse else None
    index = read_json("index.json")
    matches = []
    def visit(desc):
        obj = check(desc, True)
        if "manifests" in obj:
            for child in obj["manifests"]:
                visit(child)
        elif obj.get("config", {}).get("digest") == expected_id:
            cfg = check(obj["config"], True)
            for layer in obj.get("layers", []):
                check(layer)
            labels = cfg.get("config", {}).get("Labels", {})
            if labels.get("org.opencontainers.image.revision") != revision:
                raise ValueError("OCI revision mismatch")
            if labels.get("org.opencontainers.image.version") != version:
                raise ValueError("OCI version mismatch")
            matches.append((desc["digest"], len(obj.get("layers", []))))
    for desc in index["manifests"]:
        visit(desc)
    unique = set(matches)
    if len(unique) != 1:
        raise ValueError("expected exactly one OCI image matching the local image ID")
    manifest, layers = unique.pop()
with open(archive, "rb") as f:
    archive_digest = digest_stream(f)
result = {
    "sourceRevision": revision, "version": version,
    "manifestDigest": manifest, "configDigest": expected_id,
    "archiveDigest": archive_digest, "verifiedLayerCount": layers,
    "archiveBytes": Path(archive).stat().st_size,
    "scope": "local tested OCI archive; no registry publication or signed attestation",
}
Path(output).write_text(json.dumps(result, indent=2) + "\n")
print(json.dumps(result))
