"""Provider types are declared once, in spec.json, and drive validation, retrieval, the CLI and settings."""

from contextlib import redirect_stderr, redirect_stdout
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from t256_helper import __main__ as cli
from t256_helper.i18n import LANGUAGES, catalog
from t256_helper.providers import IMPLEMENTATIONS, PROVIDER_TYPES, ProviderError, build_index, setting
from t256_helper.spec import SPEC

LOCATIONS = {"folder": "/srv/content", "http": "https://content.example/base", "github": "owner/repo", "git": "/srv/clone"}


class RegistryTests(unittest.TestCase):
    def test_declarations_and_implementations_agree(self):
        self.assertEqual(set(IMPLEMENTATIONS), set(SPEC["provider_types"]))
        self.assertIn(SPEC["default_provider"]["type"], PROVIDER_TYPES)
        for name, kind in PROVIDER_TYPES.items():
            with self.subTest(type=name):
                self.assertTrue(callable(kind.retrieve))
                self.assertEqual(kind.indexable, kind.build_index is not None)
                self.assertLessEqual(set(kind.options), set(SPEC["provider_defaults"]))
                for language in LANGUAGES:
                    self.assertIn(kind.label, catalog(language))
                if not kind.indexable:
                    with self.assertRaisesRegex(ProviderError, "Use a local clone"):
                        build_index({"id": "x", "type": name}, 1)

    def test_defaults_apply_only_when_a_provider_has_no_value(self):
        self.assertEqual(setting({}, "timeout"), SPEC["provider_defaults"]["timeout"])
        self.assertEqual(setting({"timeout": 2}, "timeout"), 2)
        self.assertIs(setting({"enabled": False}, "enabled"), False)
        # Pages must outlast one slow provider to reach the next one.
        self.assertLess(SPEC["provider_defaults"]["timeout"], SPEC["limits"]["page_timeout_seconds"])


class AddCommandTests(unittest.TestCase):
    def add(self, kind, *options):
        with tempfile.TemporaryDirectory() as state:
            output = io.StringIO()
            with patch("sys.argv", ["t256", "--state", state, "add", "mine", kind, LOCATIONS[kind], *options]), redirect_stdout(output), redirect_stderr(output):
                self.assertEqual(cli.main(), 0, output.getvalue())
            return json.loads((Path(state) / "config.json").read_text(encoding="utf-8"))["providers"][-1]

    def test_every_type_saves_its_location_and_its_own_options(self):
        repository = {"ref": "HEAD", "directory": "cids"}
        expected = {
            "folder": {"path": LOCATIONS["folder"]},
            "http": {"url": LOCATIONS["http"]},
            "github": {"repo": LOCATIONS["github"], **repository, "use_gh": False, "api_url": "https://api.github.com"},
            "git": {"path": LOCATIONS["git"], **repository},
        }
        self.assertEqual(set(expected), set(PROVIDER_TYPES))
        for kind, fields in expected.items():
            with self.subTest(type=kind):
                self.assertEqual(self.add(kind), {"id": "mine", "type": kind, "enabled": True, **fields})

    def test_options_are_saved(self):
        provider = self.add("github", "--ref", "v1", "--directory", "files", "--token-env", "MY_TOKEN", "--api-url", "https://git.example/api/v3")
        self.assertEqual((provider["ref"], provider["directory"], provider["token_env"], provider["api_url"]),
                         ("v1", "files", "MY_TOKEN", "https://git.example/api/v3"))
        self.assertEqual(self.add("http", "--token-env", "MY_TOKEN")["token_env"], "MY_TOKEN")


if __name__ == "__main__":
    unittest.main()
