"""Build a reproducible, unpackable extension ZIP using only the standard library."""

import hashlib
import json
from pathlib import Path
from zipfile import ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
NAME = "beastacademy-mastery-extension.zip"


def package():
    manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
    # Deliberate allowlist. The working tree may contain private student reports.
    files = {
        "manifest.json", "LICENSE",
        "popup.html", "popup.js", "popup.css",
        "dashboard.html", "dashboard.js", "dashboard.css",
        *manifest["icons"].values(),
    }
    for script in manifest["content_scripts"]:
        files.update(script["js"])
        files.update(script.get("css", []))

    DIST.mkdir(exist_ok=True)
    archive = DIST / NAME
    with ZipFile(archive, "w") as bundle:
        for name in sorted(files):
            path = ROOT / name
            if not path.is_file() or path.is_symlink() or not path.resolve().is_relative_to(ROOT):
                raise ValueError(f"Invalid extension asset: {name}")
            # Fixed timestamps, modes and uncompressed entries keep these small
            # archives identical across operating systems and zlib versions.
            entry = ZipInfo(name)
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            bundle.writestr(entry, path.read_bytes())

    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    (DIST / (NAME + ".sha256")).write_bytes(f"{digest}  {NAME}\n".encode())
    print(f"Packaged {manifest['version']} in {archive.relative_to(ROOT)}")


if __name__ == "__main__":
    package()
