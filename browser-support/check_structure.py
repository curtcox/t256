#!/usr/bin/env python3
"""Check how the code is built up, against structure-baseline.json, which may only shrink.

Each check returns {problem: size}. A problem that is not in the baseline, or is larger than
there, fails. So does a baseline that allows more than is needed: --update lowers it, and never
raises it. To accept something worse, edit the baseline by hand and say why in the commit.
"""

import argparse
import ast
import json
import math
import os
from pathlib import Path
import shutil
import re
import subprocess
import sys
import tempfile

from t256_helper.spec import SPEC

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
    return total((" and ".join(sorted(Path(clone[name]["name"]).as_posix() for name in ("firstFile", "secondFile"))), clone["tokens"])
                 for clone in report["duplicates"])


def total(problems):
    """Add up the sizes of problems with the same name, so that one more of them is noticed."""
    found = {}
    for name, size in problems:
        found[name] = found.get(name, 0) + size
    return found


def eslint(rule, options, minimum=20):
    """The messages of one rule, with the file of each."""
    output = tool("eslint", "--config", BROWSER / "eslint.config.mjs", "--format", "json",
                  "--rule", json.dumps({rule: ["error", options]}), *SOURCES, statuses=(0, 1))
    files = json.loads(output)
    if len(files) < minimum:
        raise SystemExit("ESLint read too few files: " + str(len(files)))
    for file in files:
        for message in file["messages"]:
            if message["ruleId"] != rule:
                raise SystemExit("ESLint could not read " + file["filePath"] + ": " + message["message"])
            yield Path(file["filePath"]).resolve().relative_to(ROOT).as_posix(), message["message"]


def python_files():
    for path in sorted(BROWSER.rglob("*.py")):
        if not {"tests", "node_modules", "dist"} & set(path.relative_to(BROWSER).parts):
            yield path


# What only t256_helper/spec.json may write out. Media types and failure codes are names that code
# may use: test_failures.py checks that the codes used are declared.
PROVIDER_TYPES = tuple(SPEC["provider_types"])
STRINGS = (*PROVIDER_TYPES, SPEC["uri"]["browser_scheme"], SPEC["viewer_url"], SPEC["default_provider"]["url"],
           # English is the language of the source, so code may name it.
           *(name for language in SPEC["languages"][1:] for name in (language["code"], language["extension_locale"])))
NUMBERS = (SPEC["port"], *(limit for limit in SPEC["limits"].values() if limit >= 1000))
# A scheme as code uses it. In a sentence it follows or precedes a space.
SCHEMES = r"(?<! )(?:" + "|".join(re.escape(SPEC["uri"][name]) for name in ("scheme", "browser_scheme")) + r"):(?! )"
# Names the functions of each provider type.
REGISTRY = BROWSER / "t256_helper/providers.py"
# The same bytes as in curtcox/256t.org. tests/test_spec.py compares its constants with the spec.
SHARED_PARSER = "implementations/ecmascript/uri.mjs"


def product(node):
    if isinstance(node, ast.Constant) and type(node.value) is int:
        return node.value
    if isinstance(node, ast.BinOp) and isinstance(node.op, ast.Mult):
        return product(node.left) * product(node.right)
    return math.nan


def python_literals(source):
    """The spec's values in Python code, but not in documentation."""
    tree = ast.parse(source)
    skipped = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant):
            skipped.add(node.value)
        # url.scheme == "http" and table["http"] are not provider types.
        if isinstance(node, ast.Compare) and any(isinstance(part, ast.Attribute) and part.attr == "scheme" for part in ast.walk(node)):
            skipped.update(ast.walk(node))
        if isinstance(node, ast.Subscript):
            skipped.add(node.slice)
    for node in ast.walk(tree):
        if node in skipped:
            continue
        if product(node) in NUMBERS:
            yield str(product(node))
        elif isinstance(node, ast.Constant) and isinstance(node.value, str):
            scheme = re.search(SCHEMES, node.value)
            if node.value in STRINGS or scheme:
                yield node.value if node.value in STRINGS else scheme.group()


def literals():
    """Values that t256_helper/spec.json declares, written out in other code."""
    problems = [(path.relative_to(ROOT).as_posix(), value) for path in python_files()
                for value in python_literals(path.read_text(encoding="utf-8")) if path != REGISTRY or value not in PROVIDER_TYPES]
    problems += [(file, value) for file, value in eslint("t256/literals", {"strings": STRINGS, "numbers": NUMBERS, "pattern": SCHEMES}) if file != SHARED_PARSER]
    return total((file + ": " + value, 1) for file, value in problems)


COMPLEXITY = 10


def complexity():
    """Functions with more than ten independent paths."""
    ruff = subprocess.run([sys.executable, "-m", "ruff", "check", "--isolated", "--no-cache", "--select", "C901", "--config", f"lint.mccabe.max-complexity={COMPLEXITY}",
                           "--output-format", "json", *map(str, python_files())], capture_output=True, encoding="utf-8")
    if ruff.returncode not in (0, 1) or not ruff.stdout:
        raise SystemExit("ruff failed (pip install -r browser-support/requirements-checks.txt):\n" + ruff.stderr)
    problems = [(Path(item["filename"]).relative_to(ROOT).as_posix(), item["message"]) for item in json.loads(ruff.stdout)]
    problems += eslint("complexity", COMPLEXITY)
    return total((file + ": " + function_name(message), int(re.search(r"\d+", message.replace(function_name(message), "")).group())) for file, message in problems)


def function_name(message):
    """The function in "`name` is too complex (12 > 10)" or "Function 'name' has a complexity of 12."""
    quoted = re.match(r"`([^`]+)` is too|(?:[\w ]+)'([^']+)' has", message)
    return (quoted.group(1) or quoted.group(2)) if quoted else "unnamed functions"


# Scripts that find each other through these cannot be checked by their imports.
SHARED_GLOBALS = {"selector": "MemberExpression[object.name=/^(globalThis|window|self)$/][property.name=/^t256/i]", "message": "shared global"}


def boundaries():
    """Imports that the contracts in .importlinter and .dependency-cruiser.cjs forbid, and shared globals."""
    layers = subprocess.run([sys.executable, "-c", "from importlinter.cli import lint_imports_command; lint_imports_command()", "--no-cache"],
                            cwd=BROWSER, env={**os.environ, "PYTHONPATH": str(BROWSER), "COLUMNS": "300"}, capture_output=True, encoding="utf-8")
    if layers.returncode not in (0, 1) or "Contracts: " not in layers.stdout:
        raise SystemExit("import-linter failed (pip install -r browser-support/requirements-checks.txt):\n" + layers.stdout + layers.stderr)
    problems = [] if layers.returncode == 0 else re.findall(r"(?m)^- (t256_helper\S*(?: -> t256_helper\S*)?)", layers.stdout) or [layers.stdout.strip()]
    for path in python_files():
        if path.parent.name == "t256_helper":
            problems += [f"{path.relative_to(ROOT).as_posix()}: {name} is not in the standard library" for name in outside_imports(path.read_text(encoding="utf-8"))]
    report = json.loads(tool("depcruise", "--config", BROWSER / ".dependency-cruiser.cjs", "--output-type", "json",
                             "browser-support/web", "browser-support/extensions", "implementations/ecmascript"))["summary"]
    if report["totalCruised"] < 25:
        raise SystemExit("dependency-cruiser read too few files: " + str(report["totalCruised"]))
    problems += [f"{item['rule']['name']}: {item['from']} -> {item['to']}" for item in report["violations"]]
    problems += [f"{file}: {message}" for file, message in eslint("no-restricted-syntax", SHARED_GLOBALS)]
    return total((problem, 1) for problem in problems)


def outside_imports(source):
    """Packages that Python code imports by absolute name and that do not come with Python."""
    nodes = list(ast.walk(ast.parse(source)))
    names = {alias.name for node in nodes if isinstance(node, ast.Import) for alias in node.names}
    names |= {node.module for node in nodes if isinstance(node, ast.ImportFrom) and node.level == 0}
    return sorted(name for name in names if name.split(".")[0] not in sys.stdlib_module_names)


CHECKS = {"clones": clones, "literals": literals, "complexity": complexity, "boundaries": boundaries}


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
