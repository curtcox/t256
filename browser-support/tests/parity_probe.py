"""Answer parity.test.mjs: how the Python implementation treats the same inputs.

Reads {"uris": [...], "preferences": [[...], ...]} and writes the Python results as JSON.
"""

import json
import sys

from t256_helper import i18n
from t256_helper.__main__ import parser
from t256_helper.resolver import DEFAULT_CONFIG
from t256_helper.spec import SPEC
from t256_helper.uri import media_type, parse_uri


def parsed(value):
    try:
        uri = parse_uri(value)
    except ValueError:
        return None
    return {"uri": uri.text, "cid": uri.cid, "suffix": uri.suffix, "length": uri.length,
            "inline": None if uri.inline is None else list(uri.inline), "type": media_type(uri)}


if __name__ == "__main__":
    request = json.load(sys.stdin)
    json.dump({
        "uris": [parsed(value) for value in request["uris"]],
        "languages": [i18n.negotiate(", ".join(tags)) for tags in request["preferences"]],
        "translated": list(i18n.LANGUAGES),
        "mime": SPEC["media_types"],
        "config": DEFAULT_CONFIG,
        "port": parser().parse_args(["serve"]).port,
        "spec": SPEC,
    }, sys.stdout)
