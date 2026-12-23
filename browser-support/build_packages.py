#!/usr/bin/env python3
"""Build standalone per-platform helper bundles with install, update and removal launchers.

Keeps browser-support/dist/t256-desktop.zip (build_distribution.py) intact while
producing ready-to-extract bundles under browser-support/dist/packages/ for
macOS, Linux and Windows. Pass --python-runtime DIR to embed a relocatable
Python runtime inside the target platform bundle.
"""

import argparse
from pathlib import Path
import shutil
import tarfile
import zipfile

import problem_reports


POSIX_RUN = """#!/bin/sh
set -eu
ROOT="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
if [ -x "$ROOT/runtime/bin/python3" ]; then
  PYTHON="$ROOT/runtime/bin/python3"
elif [ -x "$ROOT/runtime/python3" ]; then
  PYTHON="$ROOT/runtime/python3"
else
  PYTHON="${T256_PYTHON:-python3}"
fi
exec "$PYTHON" "$ROOT/app/browser-support/run.py" "$@"
"""

POSIX_INSTALL = """#!/bin/sh
set -eu
ROOT="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
exec "$ROOT/t256" install "$@"
"""

POSIX_UNINSTALL = """#!/bin/sh
set -eu
ROOT="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
exec "$ROOT/t256" uninstall "$@"
"""

WINDOWS_RUN = (
    "@echo off\r\n"
    "setlocal\r\n"
    'set "ROOT=%~dp0"\r\n'
    'if exist "%ROOT%runtime\\python.exe" (\r\n'
    '  "%ROOT%runtime\\python.exe" "%ROOT%app\\browser-support\\run.py" %*\r\n'
    ") else (\r\n"
    '  python "%ROOT%app\\browser-support\\run.py" %*\r\n'
    ")\r\n"
)

WINDOWS_INSTALL = '@echo off\r\ncall "%~dp0t256.cmd" install %*\r\n'
WINDOWS_UNINSTALL = '@echo off\r\ncall "%~dp0t256.cmd" uninstall %*\r\n'


def collect_runtime_files(root):
    problem_reports.apply()
    files = [
        root / "resolve.html",
        root / "resolve.webmanifest",
        root / "browser-support/README.md",
        root / "browser-support/run.py",
        root / "browser-support/build_extensions.py",
        root / "browser-support/build_loader.py",
        root / "browser-support/problem_reports.py",
        root / "implementations/ecmascript/cid.js",
        root / "implementations/ecmascript/uri.mjs",
    ]
    for directory in ("t256_helper", "web", "extensions"):
        files.extend(
            path
            for path in (root / "browser-support" / directory).rglob("*")
            if path.is_file() and "__pycache__" not in path.parts
        )
    return sorted(set(files))


def stage_bundle(root, stage_dir, target, python_runtime=None):
    if stage_dir.exists():
        shutil.rmtree(stage_dir)
    app_dir = stage_dir / "app"
    for path in collect_runtime_files(root):
        rel = path.relative_to(root)
        dest = app_dir / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(path, dest)
    if python_runtime:
        shutil.copytree(python_runtime, stage_dir / "runtime", symlinks=True)
    if target == "windows":
        (stage_dir / "t256.cmd").write_bytes(WINDOWS_RUN.encode("utf-8"))
        (stage_dir / "install.cmd").write_bytes(WINDOWS_INSTALL.encode("utf-8"))
        (stage_dir / "uninstall.cmd").write_bytes(WINDOWS_UNINSTALL.encode("utf-8"))
    else:
        for name, content in (("t256", POSIX_RUN), ("install.sh", POSIX_INSTALL), ("uninstall.sh", POSIX_UNINSTALL)):
            script = stage_dir / name
            script.write_bytes(content.encode("utf-8"))
            script.chmod(0o755)


def write_zip(stage_dir, destination, prefix):
    with zipfile.ZipFile(destination, "w", zipfile.ZIP_DEFLATED) as archive:
        for path in sorted(stage_dir.rglob("*")):
            if path.is_file():
                rel = f"{prefix}/{path.relative_to(stage_dir).as_posix()}"
                info = zipfile.ZipInfo(rel)
                mode = path.stat().st_mode & 0o777
                info.external_attr = mode << 16
                info.compress_type = zipfile.ZIP_DEFLATED
                archive.writestr(info, path.read_bytes())


def write_targz(stage_dir, destination, prefix):
    with tarfile.open(destination, "w:gz") as archive:
        for path in sorted(stage_dir.rglob("*")):
            if path.is_file():
                rel = f"{prefix}/{path.relative_to(stage_dir).as_posix()}"
                archive.add(path, arcname=rel)


def build(destination, targets=("macos", "linux", "windows"), python_runtime=None, name_suffix=None):
    root = Path(__file__).resolve().parents[1]
    destination = Path(destination)
    destination.mkdir(parents=True, exist_ok=True)
    created = []
    for target in targets:
        prefix = f"t256-helper-{name_suffix}" if name_suffix and len(targets) == 1 else f"t256-helper-{target}"
        stage = destination / f".stage-{prefix}"
        try:
            stage_bundle(root, stage, target, python_runtime=python_runtime)
            if target == "linux":
                archive = destination / f"{prefix}.tar.gz"
                write_targz(stage, archive, prefix)
            else:
                archive = destination / f"{prefix}.zip"
                write_zip(stage, archive, prefix)
            created.append(archive)
        finally:
            if stage.exists():
                shutil.rmtree(stage)
    for item in created:
        print("Created " + str(item))
    return created


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Build standalone per-platform t256 helper bundles")
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parent / "dist/packages")
    parser.add_argument("--target", choices=["macos", "linux", "windows"], action="append", help="Build only the specified platform bundle(s)")
    parser.add_argument("--python-runtime", type=Path, help="Optional relocatable Python runtime directory to embed under runtime/")
    parser.add_argument("--name-suffix", help="Optional archive name suffix when building a single target (e.g. macos-arm64)")
    args = parser.parse_args()
    build(args.output, targets=tuple(args.target) if args.target else ("macos", "linux", "windows"), python_runtime=args.python_runtime, name_suffix=args.name_suffix)
