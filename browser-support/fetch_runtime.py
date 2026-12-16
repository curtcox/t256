#!/usr/bin/env python3
"""Download, SHA-256 verify, and safely extract pinned python-build-standalone runtimes."""

import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import shutil
import tarfile
from urllib.parse import urlsplit
from urllib.request import urlopen


MANIFEST_PATH = Path(__file__).resolve().parent / "python-runtimes.json"


def load_manifest(path=MANIFEST_PATH):
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(data.get("targets"), dict) or not data["targets"]:
        raise ValueError("Runtime manifest must declare targets")
    for name, entry in data["targets"].items():
        url = urlsplit(entry["url"])
        if url.scheme != "https" or not url.hostname:
            raise ValueError(f"Runtime URL for {name} must use HTTPS")
        digest = entry["sha256"]
        if not isinstance(digest, str) or len(digest) != 64 or any(c not in "0123456789abcdef" for c in digest.lower()):
            raise ValueError(f"Invalid SHA-256 digest for {name}")
    return data


def sha256_file(path):
    hasher = hashlib.sha256()
    with Path(path).open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            hasher.update(chunk)
    return hasher.hexdigest()


def verify_file(path, expected_sha256):
    actual = sha256_file(path)
    if actual.lower() != expected_sha256.lower():
        raise ValueError(f"SHA-256 mismatch for {path}: expected {expected_sha256}, got {actual}")
    return actual


def safe_extract_tar(archive_path, destination):
    destination = Path(destination).resolve()
    destination.mkdir(parents=True, exist_ok=True)
    with tarfile.open(archive_path, "r:gz") as archive:
        members = archive.getmembers()
        for member in members:
            parts = PurePosixPath(member.name).parts
            if not parts or PurePosixPath(member.name).is_absolute() or ".." in parts:
                raise ValueError(f"Unsafe archive entry path: {member.name}")
            if member.issym() or member.islnk():
                link_target = PurePosixPath(member.linkname)
                if link_target.is_absolute():
                    raise ValueError(f"Unsafe absolute link target in archive: {member.name} -> {member.linkname}")
                resolved_link = (destination / Path(*parts[:-1]) / member.linkname).resolve()
                try:
                    resolved_link.relative_to(destination)
                except ValueError as error:
                    raise ValueError(f"Archive link escapes destination: {member.name}") from error
            target_path = (destination / Path(*parts)).resolve()
            try:
                target_path.relative_to(destination)
            except ValueError as error:
                raise ValueError(f"Archive entry escapes destination: {member.name}") from error
        for member in members:
            archive.extract(member, destination)
    python_dir = destination / "python"
    return python_dir if python_dir.is_dir() else destination


def fetch_runtime(target, output_dir, manifest_path=MANIFEST_PATH, local_archive=None):
    manifest = load_manifest(manifest_path)
    if target not in manifest["targets"]:
        raise ValueError(f"Unknown runtime target: {target}")
    entry = manifest["targets"][target]
    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    archive_path = Path(local_archive) if local_archive else output_dir / entry["filename"]
    if not local_archive:
        with urlopen(entry["url"], timeout=120) as response, archive_path.open("wb") as stream:
            shutil.copyfileobj(response, stream)
    try:
        verify_file(archive_path, entry["sha256"])
    except ValueError:
        if not local_archive and archive_path.exists():
            archive_path.unlink()
        raise
    extract_root = output_dir / f"runtime-{target}"
    if extract_root.exists():
        shutil.rmtree(extract_root)
    return safe_extract_tar(archive_path, extract_root)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Fetch and verify a pinned python-build-standalone runtime")
    parser.add_argument("target", help="Target key from python-runtimes.json (e.g. macos-arm64, linux-x64, windows-x64)")
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parent / "dist/runtimes")
    parser.add_argument("--manifest", type=Path, default=MANIFEST_PATH)
    parser.add_argument("--archive", type=Path, help="Verify and extract an already-downloaded archive instead of fetching")
    args = parser.parse_args()
    runtime_dir = fetch_runtime(args.target, args.output, manifest_path=args.manifest, local_archive=args.archive)
    print(str(runtime_dir))
