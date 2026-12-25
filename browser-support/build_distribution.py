#!/usr/bin/env python3
"""Create a small source distribution with all helper/browser runtime assets."""
from pathlib import Path
import zipfile

from build_packages import collect_runtime_files


def build():
    root = Path(__file__).resolve().parents[1]
    destination = root / "browser-support/dist/t256-desktop.zip"
    destination.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(destination, "w", zipfile.ZIP_DEFLATED) as archive:
        for path in collect_runtime_files(root):
            archive.write(path, path.relative_to(root))
    print("Created browser-support/dist/t256-desktop.zip")


if __name__ == "__main__": build()
