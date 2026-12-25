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


if __name__ == "__main__":
    unittest.main()
