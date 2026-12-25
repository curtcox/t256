"""What failed, as fixed codes and wordings from spec.json.

Provider errors can quote paths, addresses or credentials. Only a code declared
there, and its fixed text, may cross to a browser, extension or problem report.
"""

from http.client import HTTPException
import subprocess
from urllib.error import HTTPError, URLError

from .providers import ProviderError
from .spec import SPEC
from .uri import VerificationError


PROVIDER = SPEC["failures"]["provider"]
HTTP = SPEC["failures"]["http"]
CLIENT = SPEC["failures"]["client"]

# The first match decides, so subclasses come before the classes they extend.
CODES = (
    (VerificationError, "verification_failed"),
    (FileNotFoundError, "not_found"),
    (PermissionError, "access_denied"),
    ((TimeoutError, subprocess.TimeoutExpired), "timeout"),
    ((URLError, HTTPException), "network_error"),
    (ValueError, "invalid_data"),
)


def describe(error):
    """The code and reason for one provider's failure."""
    if isinstance(error, HTTPError) and type(error.code) is int:
        status = str(error.code)
        return {"code": "http_" + status, "status": error.code, "reason": "HTTP " + status + ": " + HTTP.get(status, HTTP["other"])}
    if isinstance(error, URLError) and isinstance(error.reason, TimeoutError):
        error = error.reason
    if isinstance(error, ProviderError):
        code = error.code
    else:
        code = next((code for kinds, code in CODES if isinstance(error, kinds)), "provider_error")
    if code not in PROVIDER:
        code = "provider_error"
    return {"code": code, "reason": PROVIDER[code]}


def unresolved(failures, has_enabled_providers):
    """The client code when no provider returned the content."""
    if any(item.get("code") in SPEC["failures"]["authentication"] for item in failures):
        return "auth_required"
    return "provider_unavailable" if has_enabled_providers else "missing_provider"


class LaunchError(RuntimeError):
    """A declared client code for the native host; never includes credentials or bearer URLs."""

    def __init__(self, code, message=None, failures=None):
        self.code = code
        self.message = message or CLIENT[code]["message"]
        self.failures = list(failures or [])
        super().__init__(self.message)

    def to_dict(self):
        result = {"error": self.message, "code": self.code}
        if self.failures:
            result["failures"] = self.failures
        return result
