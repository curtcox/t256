#!/usr/bin/env python3
"""Check how the code is built up, against structure-baseline.json, which may only shrink.

Each check returns {problem: size}. A problem that is not in the baseline, or is larger than
there, fails. So does a baseline that allows more than is needed: --update lowers it, and never
raises it. To accept something worse, edit the baseline by hand and say why in the commit.
"""

import argparse
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
BROWSER = ROOT / "browser-support"
BASELINE = BROWSER / "structure-baseline.json"
SOURCES = ("browser-support", "implementations")
# Tests may repeat themselves. The rest is generated, or not ours.
IGNORED = ("**/tests/**", "**/node_modules/**", "**/dist/**", "**/vendor/**", "**/web/loader.js", "**/web/spec.mjs")


def tool(name, *arguments, statuses=(0,)):
    """Run a tool from the locked Node packages and return what it printed. Other statuses mean it did not work."""
    program = shutil.which(name, path=str(BROWSER / "node_modules/.bin"))
    if not program:
        raise SystemExit(name + " is missing: run npm --prefix browser-support ci")
    result = subprocess.run([program, *map(str, arguments)], cwd=ROOT, capture_output=True, encoding="utf-8")
    if result.returncode not in statuses:
        raise SystemExit(name + " failed:\n" + result.stdout + result.stderr)
    return result.stdout


def clones():
    """Copied code, by the pair of files that hold it, in tokens."""
    with tempfile.TemporaryDirectory() as directory:
        tool("jscpd", "--min-tokens", 40, "--min-lines", 4, "--format", "python,javascript", "--ignore", ",".join(IGNORED),
             "--reporters", "json", "--output", directory, *SOURCES)
        report = json.loads((Path(directory) / "jscpd-report.json").read_text(encoding="utf-8"))
    if report["statistics"]["total"]["sources"] < 40:
        raise SystemExit("jscpd read too few files: " + str(report["statistics"]["total"]["sources"]))
    found = {}
    for clone in report["duplicates"]:
        files = sorted(Path(clone[name]["name"]).as_posix() for name in ("firstFile", "secondFile"))
        found[" and ".join(files)] = found.get(" and ".join(files), 0) + clone["tokens"]
    return found


CHECKS = {"clones": clones}


def compare(found, allowed):
    """What is worse than the baseline, and which of its entries allow more than is needed."""
    worse = [f"{name}: {size}, the baseline allows {allowed.get(name, 0)}" for name, size in sorted(found.items()) if size > allowed.get(name, 0)]
    loose = [f"{name}: {found.get(name, 0)}, the baseline still allows {size}" for name, size in sorted(allowed.items()) if found.get(name, 0) < size]
    return worse, loose


def tightened(found, allowed):
    return {name: min(size, found[name]) for name, size in sorted(allowed.items()) if name in found}


def main(arguments=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("checks", nargs="*", metavar="check", help="any of: " + ", ".join(CHECKS) + " (default: all)")
    parser.add_argument("--update", action="store_true", help="lower the baseline to what is needed now")
    options = parser.parse_args(arguments)
    unknown = set(options.checks) - set(CHECKS)
    if unknown:
        parser.error("no such check: " + ", ".join(sorted(unknown)))
    baseline = json.loads(BASELINE.read_text(encoding="utf-8"))
    failed = False
    for name in options.checks or CHECKS:
        found, allowed = CHECKS[name](), baseline.get(name, {})
        if options.update:
            allowed = baseline[name] = tightened(found, allowed)
        worse, loose = compare(found, allowed)
        failed = failed or bool(worse or loose)
        print(f"{name}: " + ("worse than the baseline" if worse else "run --update to lower the baseline" if loose else f"ok, {len(allowed)} allowed"))
        for line in worse + loose:
            print("  " + line)
    if options.update:
        BASELINE.write_text(json.dumps(baseline, indent=2) + "\n", encoding="utf-8")
    return failed


if __name__ == "__main__":
    sys.exit(main())
