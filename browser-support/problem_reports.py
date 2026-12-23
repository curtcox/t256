#!/usr/bin/env python3
"""Set where "Report a problem" sends reports, from T256_PROBLEM_REPORTS, for a build.

The topic belongs to whoever builds and distributes a copy. It is never committed,
so a fork starts with reporting off. Without the variable this changes nothing.
"""

import json
import os
from pathlib import Path
import re

VARIABLE = "T256_PROBLEM_REPORTS"
CONFIG = Path(__file__).resolve().parent / "web/problem-reports-config.mjs"
OFF = "export default null;\n"
TOPIC = re.compile(r"@[a-z0-9]([a-z0-9-]{0,37}[a-z0-9])?/[A-Za-z0-9_-]{1,64}")
# 32 bytes in base64url. The last character holds four bits, so only sixteen are possible.
COORDINATE = re.compile(r"[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]")


def parse(text):
    """The setting, or ValueError. web/problem-reports.mjs applies the same rules again."""
    try:
        value = json.loads(text)
    except ValueError:
        raise ValueError(VARIABLE + " must be JSON") from None
    if not isinstance(value, dict) or set(value) != {"topic", "key", "days"}:
        raise ValueError(VARIABLE + " needs exactly topic, key and days")
    topic, key, days = value["topic"], value["key"], value["days"]
    if not isinstance(topic, str) or not TOPIC.fullmatch(topic):
        raise ValueError(VARIABLE + ": topic must look like @you/t256-reports")
    if (not isinstance(key, dict) or set(key) != {"kty", "crv", "x", "y"} or key["kty"] != "EC" or key["crv"] != "P-256"
            or not all(isinstance(key[name], str) and COORDINATE.fullmatch(key[name]) for name in "xy")):
        raise ValueError(VARIABLE + ": key must be the topic's public key, with only kty, crv, x and y")
    if type(days) is not int or not 1 <= days <= 90:
        raise ValueError(VARIABLE + ": days must be a whole number from 1 to 90")
    return value


def apply(config=CONFIG, environ=os.environ):
    """Write the setting into the source tree being built. A wrong one stops the build."""
    text = environ.get(VARIABLE, "").strip()
    if text:
        value = parse(text)
        Path(config).write_text("// Written by problem_reports.py for this build. Do not commit it.\nexport default "
                                + json.dumps(value) + ";\n", encoding="utf-8")


if __name__ == "__main__":
    apply()
