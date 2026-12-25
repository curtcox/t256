"""Protocol constants and defaults shared with the pages and extensions.

spec.json is the only place to change them. build_loader.py generates web/spec.mjs
from it, and tests/test_spec.py checks the copies that cannot read it.
"""

import json
from pathlib import Path

SPEC = json.loads((Path(__file__).resolve().parent / "spec.json").read_text(encoding="utf-8"))
