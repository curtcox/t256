"""Strict parsing and verification according to draft-cox-t256-uri-scheme-00."""

import base64
import hashlib
import re
from dataclasses import dataclass

from .spec import SPEC


SCHEME = SPEC["uri"]["scheme"]
INLINE_BYTES = SPEC["uri"]["inline_bytes"]
URI_PATTERN = re.compile("(?i:" + re.escape(SCHEME) + "):(" + SPEC["uri"]["cid"] + ")(" + SPEC["uri"]["suffix"] + ")")


class VerificationError(ValueError):
    pass


def encode(data):
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def decode(value):
    data = base64.b64decode(value + "=" * (-len(value) % 4), altchars=b"-_", validate=True)
    if encode(data) != value:
        raise ValueError("Noncanonical base64url encoding")
    return data


def compute_cid(content):
    if len(content) >= 2**48:
        raise ValueError("Content exceeds the 48-bit length limit")
    payload = content if len(content) <= INLINE_BYTES else hashlib.sha512(content).digest()
    return encode(len(content).to_bytes(6, "big")) + encode(payload)


@dataclass(frozen=True)
class URI:
    cid: str
    suffix: str
    length: int
    inline: object

    @property
    def text(self):
        return SCHEME + ":" + self.cid + self.suffix

    def verify(self, content):
        if compute_cid(content) != self.cid:
            raise VerificationError("Content does not match its CID")


def parse_uri(value):
    if not isinstance(value, str):
        raise ValueError("Expected a t256 URI")
    match = URI_PATTERN.fullmatch(value)
    if not match:
        raise ValueError("Expected t256:<CID>[.suffix], without //, escapes, query, or fragment")
    cid, suffix = match.groups()
    length = int.from_bytes(decode(cid[:8]), "big")
    payload = decode(cid[8:])
    expected = length if length <= INLINE_BYTES else hashlib.sha512().digest_size
    if len(payload) != expected:
        raise ValueError("CID payload length does not match its length prefix")
    return URI(cid, suffix.lower(), length, payload if length <= INLINE_BYTES else None)


def cid_uri(value):
    """Parse a CID, with or without a suffix, that has no scheme."""
    return parse_uri(SCHEME + ":" + value)


def media_type(uri):
    return SPEC["media_types"].get(uri.suffix.rsplit(".", 1)[-1], SPEC["default_media_type"])
