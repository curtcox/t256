"""t256_helper/spec.json is the source. These files hold copies because they cannot read it."""

import json
from pathlib import Path
import re
import tempfile
import unittest

import build_loader
from t256_helper.spec import SPEC

ROOT = Path(__file__).resolve().parents[2]
BROWSER = ROOT / "browser-support"


def read(path):
    return (ROOT / path).read_text(encoding="utf-8")


class SpecTests(unittest.TestCase):
    def test_generated_files_are_current(self):
        for target, content in build_loader.GENERATED.items():
            self.assertEqual(target.read_text(encoding="utf-8"), content(), target.name + ": run build_loader.py")

    def test_shared_parser_matches_the_spec(self):
        # uri.mjs is kept byte for byte the same as in curtcox/256t.org, which has no spec file.
        source = read("implementations/ecmascript/uri.mjs")
        uri = SPEC["uri"]
        self.assertIn("/^(" + uri["scheme"] + "):(" + uri["cid"] + ")(" + uri["suffix"] + ")$/i.exec(value)", source)
        table = re.search(r"const types = \{(.*?)\};", source).group(1)
        self.assertEqual(dict(re.findall(r"(\w+): '([^']+)'", table)), SPEC["media_types"])
        self.assertIn("?? '" + SPEC["default_media_type"] + "'", source)
        self.assertEqual(set(re.findall(r"length <= (\d+)", source)), {str(uri["inline_bytes"])})

    def test_pages_and_manifest_match_the_spec(self):
        manifest = json.loads(read("resolve.webmanifest"))
        self.assertEqual([item["protocol"] for item in manifest["protocol_handlers"]], [SPEC["uri"]["browser_scheme"]])
        page = read("resolve.html")
        self.assertIn("<code>" + SPEC["uri"]["browser_scheme"] + ":</code>", page)
        providers = re.search(r'<textarea id="providers"[^>]*>(.*?)</textarea>', page, re.S).group(1).split()
        self.assertEqual(providers[0], SPEC["default_provider"]["url"])
        for path in ("resolve.html", "browser-support/web/demo.html"):
            self.assertIn('placeholder="http://127.0.0.1:' + str(SPEC["port"]) + '/s/…"', read(path), path)
        for path in ("shared/popup.html", "firefox/handler.html"):
            self.assertIn('id="viewer" value="' + SPEC["viewer_url"] + '"', read("browser-support/extensions/" + path), path)

    def test_every_translation_has_a_catalog(self):
        codes = {entry["code"] for entry in SPEC["languages"]} - {"en"}
        self.assertEqual({path.stem for path in (BROWSER / "web/locales").glob("*.json")}, codes)


class BundleTests(unittest.TestCase):
    def bundle(self, **modules):
        with tempfile.TemporaryDirectory() as directory:
            for name, source in modules.items():
                (Path(directory) / (name + ".mjs")).write_text(source, encoding="utf-8")
            return build_loader.bundle(Path(directory) / "entry.mjs")

    def test_a_module_appears_once_and_before_its_users(self):
        script = self.bundle(entry="import { a as x } from './a.mjs';\nimport * as b from './b.mjs';\n",
                             a="import { b } from './b.mjs';\nexport const a = b;\n", b="export const b = 1;\n")
        self.assertEqual(script.count("const b_mjs = "), 1)
        self.assertLess(script.index("const b_mjs = "), script.index("const a_mjs = "))
        self.assertIn("const { a: x } = a_mjs;", script)
        self.assertIn("const b = b_mjs;", script)

    def test_module_syntax_that_would_be_mistranslated_stops_the_build(self):
        for source in ("export default 1;\n", "export { x };\n", "import x from './a.mjs';\n", "import './a.mjs';\n", "export * from './a.mjs';\n",
                       "import { a } from 'package';\n", "export let x = 1;\n"):
            with self.subTest(source), self.assertRaises(ValueError):
                self.bundle(entry=source, a="export const a = 1;\n")
        with self.assertRaisesRegex(ValueError, "Circular"):
            self.bundle(entry="import { a } from './a.mjs';\n", a="import { e } from './entry.mjs';\n")


if __name__ == "__main__":
    unittest.main()
