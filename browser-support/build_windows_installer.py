#!/usr/bin/env python3
"""Stage and optionally compile the per-user Windows Inno Setup installer."""

import argparse
from pathlib import Path
import shutil
import subprocess

from build_packages import stage_bundle


def build(destination, version="0.1.0", python_runtime=None, sign_command=None, stage_only=False):
    root = Path(__file__).resolve().parents[1]
    destination = Path(destination)
    destination.mkdir(parents=True, exist_ok=True)
    stage_dir = destination / "stage"
    stage_bundle(root, stage_dir, "windows", python_runtime=python_runtime)

    template = (root / "browser-support/windows/t256-helper.iss.in").read_text(encoding="utf-8")
    sign_directive = "SignTool=t256sign" if sign_command else "; Unsigned build (supply --sign-command for Authenticode)"
    iss_text = (
        template.replace("@VERSION@", version)
        .replace("@OUTPUT_DIR@", str(destination.resolve()))
        .replace("@STAGE_DIR@", str(stage_dir.resolve()))
        .replace("@SIGN_DIRECTIVE@", sign_directive)
    )
    iss_path = destination / "t256-helper.iss"
    iss_path.write_bytes(iss_text.replace("\r\n", "\n").replace("\n", "\r\n").encode("utf-8"))

    if stage_only:
        print("Staged Windows installer at " + str(iss_path))
        return iss_path

    iscc = shutil.which("iscc") or shutil.which("ISCC.exe")
    if not iscc:
        raise FileNotFoundError("Inno Setup compiler (iscc) was not found on PATH; pass --stage-only to generate the .iss script")
    command = [iscc]
    if sign_command:
        command.append("/St256sign=" + sign_command)
    command.append(str(iss_path))
    subprocess.run(command, check=True)
    exe = destination / f"t256-Helper-Setup-{version}.exe"
    print("Created " + str(exe))
    return exe


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Build per-user Windows Inno Setup installer for t256 Helper")
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parent / "dist/windows")
    parser.add_argument("--version", default="0.1.0")
    parser.add_argument("--python-runtime", type=Path, help="Optional relocatable Windows Python runtime directory to embed")
    parser.add_argument("--sign-command", help="Optional signtool command template containing $f for Authenticode signing")
    parser.add_argument("--stage-only", action="store_true", help="Stage files and render t256-helper.iss without running iscc")
    args = parser.parse_args()
    build(args.output, version=args.version, python_runtime=args.python_runtime, sign_command=args.sign_command, stage_only=args.stage_only)
