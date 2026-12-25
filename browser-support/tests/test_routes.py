"""The helper's two route tables: public files (assets.py) and management operations (api.py)."""

import json
from pathlib import Path
import posixpath
import re
import tempfile
import threading
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from t256_helper.api import OPERATIONS
from t256_helper.assets import ASSETS, MEDIA_TYPES, SITE
from t256_helper.resolver import Resolver
from t256_helper.server import Gateway


class RouteTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory()
        cls.server = Gateway(Resolver(Path(cls.temp.name) / "state"), 0)
        cls.thread = threading.Thread(target=cls.server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown(); cls.server.server_close(); cls.thread.join()
        cls.temp.cleanup()

    def status(self, method, path, **headers):
        body = b"{}" if method == "POST" else None
        try:
            with urlopen(Request(self.server.origin + path, data=body, method=method, headers=headers), timeout=5) as response:
                return response.status, response.headers, response.read()
        except HTTPError as error:
            return error.code, error.headers, error.read()

    def test_every_management_operation_needs_the_settings_capability(self):
        for method, path in OPERATIONS:
            for headers in ({}, {"Authorization": "Bearer " + self.server.view},
                            {"Authorization": "Bearer " + self.server.admin, "Origin": "https://other.example"}):
                with self.subTest(method=method, path=path, headers=list(headers)):
                    status, _, body = self.status(method, path, **headers)
                    self.assertEqual((status, json.loads(body)), (403, {"error": "Management access required"}))

    def test_unknown_operations_are_refused(self):
        authorized = {"Authorization": "Bearer " + self.server.admin}
        self.assertEqual(self.status("POST", "/api/unknown", **authorized)[0], 404)
        self.assertEqual(self.status("GET", "/api/unknown", **authorized)[0], 403)

    def test_every_asset_is_served_with_its_type_and_policy(self):
        for path, asset in ASSETS.items():
            with self.subTest(path=path):
                status, headers, body = self.status("GET", path)
                self.assertEqual(status, 200)
                self.assertEqual(headers["Content-Type"], MEDIA_TYPES[asset.file.suffix])
                self.assertEqual(headers["Content-Security-Policy"], asset.policy or None)
                self.assertEqual(body, asset.file.read_bytes())

    def test_modules_imported_by_served_modules_are_served(self):
        found = 0
        for path, asset in ASSETS.items():
            if asset.file.suffix not in (".js", ".mjs"):
                continue
            source = asset.file.read_text(encoding="utf-8")
            for target in re.findall(r"""(?:\bfrom|^import|\bimport\()\s*['"](\.[^'"]+)['"]""", source, re.M):
                found += 1
                self.assertIn(posixpath.normpath(posixpath.join(posixpath.dirname(path), target)), ASSETS, path)
        self.assertGreater(found, 20)

    def test_source_and_settings_files_are_not_served(self):
        served = {asset.file.relative_to(SITE).as_posix() for asset in ASSETS.values()}
        self.assertTrue(all(name.startswith(("browser-support/web/", "implementations/ecmascript/", "resolve.")) for name in served))
        for path in ("/browser-support/t256_helper/server.py", "/AGENTS.md", "/../config.json", "/browser-support/web/settings.html"):
            self.assertEqual(self.status("GET", path)[0], 403, path)


if __name__ == "__main__":
    unittest.main()
