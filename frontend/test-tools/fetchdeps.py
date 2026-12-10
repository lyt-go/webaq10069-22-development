#!/usr/bin/env python3
"""Resolve Debian package names to .deb URLs from the bookworm arm64 Packages index."""
import gzip
import os
import sys
import urllib.error
import urllib.request

MIRROR = "https://deb.debian.org/debian"
SUITES = ["bookworm", "bookworm-security"]
SECURITY_BASE = "https://deb.debian.org/debian-security"
ARCH = "arm64"
OUT_DIR = sys.argv[1]
WANTED = set(sys.argv[2:])

os.makedirs(OUT_DIR, exist_ok=True)

# package -> (base_url, filename, version) ; later suites override earlier ones.
resolved = {}
for suite in SUITES:
    base = SECURITY_BASE if suite.endswith("-security") else MIRROR
    url = f"{base}/dists/{suite}/main/binary-{ARCH}/Packages.gz"
    try:
        with urllib.request.urlopen(url, timeout=60) as resp:
            raw = gzip.decompress(resp.read()).decode("utf-8")
    except urllib.error.HTTPError as exc:
        print(f"skip {suite}: {exc.code}", file=sys.stderr)
        continue
    for block in raw.split("\n\n"):
        name = filename = version = ""
        for line in block.splitlines():
            if line.startswith("Package: "):
                name = line[9:]
            elif line.startswith("Filename: "):
                filename = line[10:]
            elif line.startswith("Version: "):
                version = line[9:]
        if name in WANTED and filename:
            resolved[name] = (base, filename, version)

missing = WANTED - set(resolved)
if missing:
    print("MISSING:", sorted(missing), file=sys.stderr)
    sys.exit(1)

for name, (base, filename, version) in sorted(resolved.items()):
    deb_path = os.path.join(OUT_DIR, filename.rsplit("/", 1)[-1])
    if os.path.exists(deb_path):
        print(f"have {name} {version}")
        continue
    print(f"get  {name} {version} -> {deb_path}")
    urllib.request.urlretrieve(f"{base}/{filename}", deb_path)
