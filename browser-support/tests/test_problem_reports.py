import hashlib
import json
from pathlib import Path
import tempfile
import threading
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen
import zipfile

import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import build_extensions
import problem_reports
from t256_helper.resolver import Resolver
from t256_helper.server import Gateway
from t256_helper.uri import compute_cid

ROOT = Path(__file__).resolve().parents[1]
VALID = {"topic": "@example/t256-reports", "days": 14, "key": {
    "kty": "EC", "crv": "P-256", "x": "f83OJ3D2xF1Bg8vub9tLe1gHMzV76e8Tus9uPHvRVEU", "y": "x_FEzRu9m36HLN_tue659LNpXW6pCyStikYjKIWI5a0"}}


class SettingTests(unittest.TestCase):
    def test_vendored_client_is_unmodified(self):
        vendor = ROOT / "web/vendor/subetha"
        lines = (vendor / "SHA256SUMS").read_text(encoding="utf-8").split("\n")
        expected = dict(reversed(line.split("  ")) for line in lines if line)
        self.assertEqual(set(expected), {"reports.js", "LICENSE"})
        for name, digest in expected.items():
            self.assertEqual(hashlib.sha256((vendor / name).read_bytes()).hexdigest(), digest, name)

    def test_a_build_sets_the_topic_and_a_wrong_one_stops_it(self):
        with tempfile.TemporaryDirectory() as directory:
            config = Path(directory) / "config.mjs"
            problem_reports.apply(config, {})
            problem_reports.apply(config, {problem_reports.VARIABLE: "  "})
            self.assertFalse(config.exists())
            wrong = ["{", "[]", "null", json.dumps({**VALID, "extra": 1}), json.dumps({**VALID, "topic": "reports"}),
                     json.dumps({**VALID, "days": True}), json.dumps({**VALID, "days": 91}),
                     json.dumps({**VALID, "key": {**VALID["key"], "d": VALID["key"]["x"]}}),
                     json.dumps({**VALID, "key": {**VALID["key"], "x": "short"}})]
            for text in wrong:
                with self.assertRaises(ValueError, msg=text): problem_reports.apply(config, {problem_reports.VARIABLE: text})
            self.assertFalse(config.exists())
            problem_reports.apply(config, {problem_reports.VARIABLE: json.dumps(VALID)})
            written = config.read_text(encoding="utf-8").split("export default ")[1].rstrip(";\n")
            self.assertEqual(json.loads(written), VALID)

    def test_extensions_carry_the_client_and_firefox_stays_off(self):
        with tempfile.TemporaryDirectory() as directory:
            build_extensions.build(Path(directory))
            for browser in ("chromium", "firefox", "safari"):
                with zipfile.ZipFile(Path(directory) / (browser + ".zip")) as archive:
                    names = set(archive.namelist())
                self.assertLessEqual({"problem-reports.mjs", "problem-reports-config.mjs", "vendor/subetha/reports.js", "vendor/subetha/LICENSE"}, names)
            firefox = Path(directory) / "firefox"
            self.assertEqual((firefox / "problem-reports-config.mjs").read_text(encoding="utf-8"), problem_reports.OFF)
            manifest = json.loads((firefox / "manifest.json").read_text(encoding="utf-8"))
            self.assertEqual(manifest["browser_specific_settings"]["gecko"]["data_collection_permissions"], {"required": ["none"]})


class HelperProblemTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.resolver = Resolver(Path(self.temp.name) / "state")
        self.resolver.configure({**self.resolver.config, "providers": [{"id": "private-files", "type": "folder", "path": self.temp.name}]})
        self.server = Gateway(self.resolver, 0)
        self.thread = threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown(); self.server.server_close(); self.thread.join()
        self.temp.cleanup()

    def request(self, path, body=None, admin=True):
        headers = {"Authorization": "Bearer " + self.server.admin, "Content-Type": "application/json"} if admin else {}
        return urlopen(Request(self.server.origin + path, data=json.dumps(body).encode() if body is not None else None, headers=headers), timeout=5)

    def test_failures_are_kept_by_code_only_and_need_management(self):
        cid = compute_cid(b"missing private content" * 8)
        for path, body in [("/api/check", {"uri": "t256:" + cid}), ("/api/index?id=private-files-2", None), ("/api/private", {}),
                           ("/s/" + self.server.view + "/raw/" + cid, None), ("/s/wrong-capability/raw/" + cid, None)]:
            with self.assertRaises(HTTPError): self.request(path, body)
        with self.assertRaises(HTTPError) as failure: self.request("/api/problems", admin=False)
        self.assertEqual(failure.exception.code, 403)
        text = self.request("/api/problems").read().decode()
        for secret in (cid, "private", self.server.view, self.server.admin, self.temp.name, "wrong-capability"):
            self.assertNotIn(secret, text)
        problems = json.loads(text)["problems"]
        self.assertEqual([(item["operation"], item["status"]) for item in problems], [("/api/check", 404), ("/api/index", 400), ("content/raw", 404)])
        self.assertEqual(problems[0]["failures"], [{"code": "not_found"}])
        self.assertEqual(problems[0]["kind"], "ResolutionError")

    def test_only_the_settings_page_may_reach_subetha(self):
        self.assertIn("; connect-src 'self' https://subetha.us", self.request("/").headers["Content-Security-Policy"])
        self.assertNotIn("subetha", self.request("/demo.html").headers["Content-Security-Policy"])
        for prefix in ("/", "/browser-support/web/"):
            for name in ("problem-reports.mjs", "problem-reports-config.mjs", "vendor/subetha/reports.js"):
                self.assertEqual(self.request(prefix + name).read(), (ROOT / "web" / name).read_bytes())


if __name__ == "__main__":
    unittest.main()
