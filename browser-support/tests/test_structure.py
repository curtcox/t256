import contextlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import check_structure


class RatchetTests(unittest.TestCase):
    """The tools themselves run in their own CI job. This is how their results are judged."""

    def run_with(self, found, allowed, *arguments):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "baseline.json"
            path.write_text(json.dumps({"clones": allowed}), encoding="utf-8")
            output = io.StringIO()
            with patch.object(check_structure, "BASELINE", path), patch.object(check_structure, "CHECKS", {"clones": lambda: found}), contextlib.redirect_stdout(output):
                failed = check_structure.main(list(arguments))
            return failed, output.getvalue(), json.loads(path.read_text(encoding="utf-8"))["clones"]

    def test_only_what_the_baseline_allows_passes(self):
        self.assertFalse(self.run_with({}, {})[0])
        self.assertFalse(self.run_with({"a": 5}, {"a": 5})[0])
        for found, allowed in (({"a": 6}, {"a": 5}), ({"b": 1}, {"a": 5}), ({"a": 1}, {})):
            self.assertTrue(self.run_with(found, allowed)[0])

    def test_an_improvement_must_be_kept(self):
        failed, output, _ = self.run_with({"a": 4}, {"a": 5, "b": 3})
        self.assertTrue(failed)
        self.assertIn("a: 4, the baseline still allows 5", output)
        self.assertIn("b: 0, the baseline still allows 3", output)

    def test_update_lowers_the_baseline_and_never_raises_it(self):
        self.assertEqual(self.run_with({"a": 4}, {"a": 5, "b": 3}, "--update")[::2], (False, {"a": 4}))
        self.assertEqual(self.run_with({"a": 6, "c": 1}, {"a": 5}, "--update")[::2], (True, {"a": 5}))

    def test_the_committed_baseline_names_only_checks_that_exist(self):
        self.assertEqual(set(json.loads(check_structure.BASELINE.read_text(encoding="utf-8"))), set(check_structure.CHECKS))


class LiteralTests(unittest.TestCase):
    def found(self, source):
        return list(check_structure.python_literals(source))

    def test_values_of_the_spec_are_found_however_they_are_written(self):
        for source, value in (('kind == "folder"', "folder"), ('if kind in ("http", "github"): pass', "http"), ("port = 25600", "25600"),
                              ("limit = 64 * 1024 * 1024", "67108864"), ("re.compile('^t256:(.*)')", "t256:"), ('f"t256:{cid}"', "t256:"),
                              ('scheme = "web+tcontent"', "web+tcontent"), ('language == "pt-BR"', "pt-BR")):
            self.assertIn(value, self.found(source), source)

    def test_other_uses_of_the_same_words_are_not(self):
        for source in ('url.scheme in ("http", "https")', 'reasons["http"]', '"""t256:CID"""', 'error("Expected t256:<CID>[.suffix]")',
                       'print("t256: " + text)', 'language == "en"', "size = 1024 * 1024"):
            self.assertEqual(self.found(source), [], source)


class ComplexityTests(unittest.TestCase):
    def test_functions_are_named_without_their_line(self):
        for message, name in (("`do_GET` is too complex (31 > 10)", "do_GET"), ("Async method 'read' has a complexity of 16. Maximum allowed is 10.", "read"),
                              ("Function 'process' has a complexity of 23. Maximum allowed is 10.", "process"),
                              ("Async arrow function has a complexity of 17. Maximum allowed is 10.", "unnamed functions")):
            self.assertEqual(check_structure.function_name(message), name)

    def test_another_problem_of_the_same_name_counts(self):
        self.assertEqual(check_structure.total([("a", 11), ("b", 2), ("a", 12)]), {"a": 23, "b": 2})


class ImportTests(unittest.TestCase):
    def test_only_packages_from_elsewhere_are_reported(self):
        source = "import os.path, requests\nfrom urllib.request import urlopen\nfrom yaml.nodes import Node\nfrom . import uri\nfrom .spec import SPEC\n"
        self.assertEqual(check_structure.outside_imports(source), ["requests", "yaml.nodes"])


class WorkflowTests(unittest.TestCase):
    def test_pushes_and_releases_require_the_checks(self):
        workflows = Path(__file__).resolve().parents[2] / ".github/workflows"
        for name in ("browser-support.yml", "release.yml"):
            self.assertIn("  structure:\n    uses: ./.github/workflows/structure.yml\n", (workflows / name).read_text(encoding="utf-8"))
        self.assertRegex((workflows / "release.yml").read_text(encoding="utf-8"), r"  publish:\n    needs: \[structure, ")
        self.assertIn("run: python browser-support/check_structure.py\n", (workflows / "structure.yml").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
