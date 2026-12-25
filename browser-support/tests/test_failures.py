"""Failure codes, reasons and statuses are declared in spec.json for the helper, native hosts and pages."""

from pathlib import Path
import re
import unittest

from t256_helper.failures import CLIENT, CODES, HTTP, PROVIDER, LaunchError, describe, unresolved
from t256_helper.i18n import LANGUAGES, catalog
from t256_helper.providers import ProviderError
from t256_helper.spec import SPEC

BROWSER = Path(__file__).resolve().parents[1]


def codes(path, pattern):
    return set(re.findall(pattern, (BROWSER / path).read_text(encoding="utf-8")))


class FailureTests(unittest.TestCase):
    def test_every_code_in_use_is_declared(self):
        raised = codes("t256_helper/providers.py", r'raise ProviderError\(.*, "(\w+)"\)')
        self.assertGreater(len(raised), 5)
        self.assertLessEqual(raised | {code for _, code in CODES}, set(PROVIDER))
        for path, pattern in (
                ("t256_helper/server.py", r'refuse\("(\w+)"'), ("t256_helper/desktop.py", r'LaunchError\("(\w+)"'),
                ("t256_helper/desktop.py", r'"code": "(\w+)"'), ("extensions/shared/background.mjs", r"code = '(\w+)'"),
                ("extensions/safari/SafariWebExtensionHandler.swift", r'"code": "(\w+)"')):
            with self.subTest(path=path, pattern=pattern):
                used = codes(path, pattern)
                self.assertTrue(used)
                self.assertLessEqual(used, set(CLIENT))
        self.assertTrue(all("status" in CLIENT[code] for code in codes("t256_helper/server.py", r'refuse\("(\w+)"')))

    def test_every_reason_is_translated(self):
        for language in LANGUAGES:
            messages = catalog(language)
            for text in [*PROVIDER.values(), *HTTP.values(), *(entry["message"] for entry in CLIENT.values())]:
                self.assertIn(text, messages, language)

    def test_client_code_follows_from_the_provider_codes(self):
        self.assertEqual(unresolved([], False), "missing_provider")
        self.assertEqual(unresolved([{"code": "not_found"}], True), "provider_unavailable")
        for code in SPEC["failures"]["authentication"]:
            self.assertEqual(unresolved([{"code": "timeout"}, {"code": code}], True), "auth_required")
            self.assertTrue(code in PROVIDER or code.replace("http_", "") in HTTP)

    def test_undeclared_provider_codes_and_text_do_not_cross(self):
        self.assertEqual(describe(ProviderError("/private/path", "surprise")), {"code": "provider_error", "reason": PROVIDER["provider_error"]})
        self.assertEqual(LaunchError("missing_provider").to_dict(), {"error": CLIENT["missing_provider"]["message"], "code": "missing_provider"})


if __name__ == "__main__":
    unittest.main()
