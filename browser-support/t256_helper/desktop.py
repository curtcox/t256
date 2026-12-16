"""Start/reuse the helper and respond to browser native messages."""

import json
import os
from pathlib import Path
import struct
import subprocess
import sys
import time
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen
import webbrowser

from .resolver import ResolutionError
from .uri import parse_uri


ENTRY = Path(__file__).resolve().parents[1] / "run.py"
STARTUP_TIMEOUT = 30
AUTH_FAILURE_CODES = frozenset({"auth_missing", "auth_unavailable", "http_401", "http_403"})


class LaunchError(RuntimeError):
    """Typed launch diagnostic; never includes credentials or bearer URLs."""

    def __init__(self, code, message, failures=None):
        super().__init__(message)
        self.code = code
        self.message = message
        self.failures = list(failures or [])

    def to_dict(self):
        result = {"error": self.message, "code": self.code}
        if self.failures:
            result["failures"] = self.failures
        return result


def classify_resolution_error(error, has_enabled_providers=True):
    if any(item.get("code") in AUTH_FAILURE_CODES for item in error.failures):
        return LaunchError("auth_required", "Provider authentication is missing or was rejected", error.failures)
    if not has_enabled_providers:
        return LaunchError("missing_provider", "No enabled content providers are configured", error.failures)
    return LaunchError("missing_provider", str(error), error.failures)


def launch_browser(url, opener=None):
    try:
        opened = (opener or webbrowser.open)(url)
    except webbrowser.Error:
        opened = False
    if not opened:
        raise LaunchError("browser_launch_blocked", "Browser launch was blocked or no default browser is available")
    return True


def running_gateway(resolver):
    runtime = json.loads((resolver.directory / "runtime.json").read_text(encoding="utf-8"))
    parts = urlsplit(runtime["origin"])
    if parts.scheme != "http" or parts.hostname != "127.0.0.1" or parts.path:
        raise ValueError("Invalid helper runtime address")
    # Authenticate the running instance; a stale port or another local service is insufficient.
    request = Request(runtime["origin"] + "/api/config", headers={"Authorization": "Bearer " + runtime["admin"]})
    try:
        with urlopen(request, timeout=2) as response:
            if json.load(response).get("version") != 1:
                raise ValueError("Unsupported running helper")
    except HTTPError as error:
        if error.code == 403:
            raise LaunchError("expired_connection", "Helper connection expired; restart or reopen from helper settings") from error
        raise
    return runtime


def ensure_gateway(resolver):
    try:
        return running_gateway(resolver)
    except (OSError, ValueError, KeyError, LaunchError):
        pass
    deadline = time.monotonic() + STARTUP_TIMEOUT
    lock = resolver.directory / "gateway-start.lock"
    owned = False
    while time.monotonic() < deadline:
        try:
            return running_gateway(resolver)
        except (OSError, ValueError, KeyError, LaunchError):
            pass
        try:
            fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
            os.close(fd)
            owned = True
            break
        except FileExistsError:
            try:
                if time.time() - lock.stat().st_mtime > STARTUP_TIMEOUT + 15: lock.unlink()
            except FileNotFoundError: pass
            time.sleep(0.05)
    if not owned:
        raise LaunchError("helper_unavailable", "Another helper startup did not complete within thirty seconds")
    try:
        # Another caller may have finished between the first check and lock acquisition.
        try:
            return running_gateway(resolver)
        except (OSError, ValueError, KeyError, LaunchError):
            pass
        log = resolver.directory / "helper.log"
        with log.open("ab") as output:
            if sys.platform != "win32": log.chmod(0o600)
            options = {"creationflags": subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP} if sys.platform == "win32" else {"start_new_session": True}
            process = subprocess.Popen([sys.executable, str(ENTRY), "--state", str(resolver.directory), "serve", "--port", "0"],
                                       stdin=subprocess.DEVNULL, stdout=output, stderr=output, **options)
        while time.monotonic() < deadline:
            if process.poll() is not None:
                raise LaunchError("helper_unavailable", "Helper could not start; check helper.log in the settings directory")
            try:
                return running_gateway(resolver)
            except (OSError, ValueError, KeyError, LaunchError):
                time.sleep(0.05)
        process.terminate()
        raise LaunchError("helper_unavailable", "Helper did not become ready within thirty seconds")
    finally:
        lock.unlink(missing_ok=True)


def preflight_uri(resolver, uri, verify=False):
    if resolver is None:
        return
    if uri.length > resolver.config["max_bytes"]:
        raise LaunchError("invalid_uri", "Content exceeds the configured size limit")
    if uri.inline is not None:
        return
    has_enabled = any(provider.get("enabled", True) for provider in resolver.config.get("providers", []))
    cached = (resolver.cache / uri.cid).exists()
    if not has_enabled and not cached:
        raise LaunchError("missing_provider", "No enabled content providers are configured")
    if verify:
        try:
            resolver.resolve(uri.text)
        except ResolutionError as error:
            raise classify_resolution_error(error, has_enabled) from error


def open_uri(resolver, value, destination="browser", opener=None, verify=False):
    if destination not in ("browser", "extension"):
        raise ValueError("Unsupported launch destination")
    try:
        uri = parse_uri(value)
    except ValueError as error:
        raise LaunchError("invalid_uri", str(error)) from error
    preflight_uri(resolver, uri, verify=verify)
    runtime = ensure_gateway(resolver)
    url = runtime["origin"] + "/s/" + runtime["view"] + "/view/" + uri.cid + uri.suffix
    if destination == "browser":
        launch_browser(url, opener=opener)
    return url


def dispatch(resolver, message, opener=None):
    if not isinstance(message, dict):
        raise ValueError("Native request must be an object")
    action = message.get("action")
    if action == "settings":
        destination = message.get("destination", "extension")
        if destination not in ("extension", "browser"):
            raise ValueError("Unsupported launch destination")
        runtime = ensure_gateway(resolver)
        url = runtime["settings_url"]
        if destination == "browser":
            launch_browser(url, opener=opener)
        return {"url": url, "destination": destination}
    if action == "open":
        destination = message.get("destination", "extension")
        verify = bool(message.get("verify", False))
        url = open_uri(resolver, message.get("uri"), destination=destination, opener=opener, verify=verify)
        return {"url": url, "uri": parse_uri(message.get("uri")).text, "destination": destination}
    if action == "connection":
        runtime = ensure_gateway(resolver)
        origin = message.get("origin")
        if origin not in resolver.config.get("allowed_origins", []):
            raise LaunchError("origin_not_granted", "Grant this website access in the helper settings first")
        request = Request(runtime["origin"] + "/api/grant", data=json.dumps({"origin": origin}).encode(),
                          headers={"Authorization": "Bearer " + runtime["admin"], "Content-Type": "application/json"})
        try:
            with urlopen(request, timeout=5) as response:
                return json.load(response)
        except HTTPError as error:
            if error.code == 403:
                raise LaunchError("expired_connection", "Helper connection expired; restart or reopen from helper settings") from error
            raise
    raise ValueError("Unsupported native action")


def read_exact(stream, length):
    result = bytearray()
    while len(result) < length:
        part = stream.read(length - len(result))
        if not part:
            raise EOFError("Truncated native message")
        result.extend(part)
    return bytes(result)


def native_host(resolver, input_stream=None, output_stream=None):
    input_stream = input_stream or sys.stdin.buffer
    output_stream = output_stream or sys.stdout.buffer
    # Windows text mode must not translate protocol bytes or newline characters.
    if sys.platform == "win32" and input_stream is sys.stdin.buffer:
        import msvcrt, os
        msvcrt.setmode(sys.stdin.fileno(), os.O_BINARY)
        msvcrt.setmode(sys.stdout.fileno(), os.O_BINARY)
    while True:
        header = input_stream.read(4)
        if not header:
            return
        if len(header) < 4:
            header += read_exact(input_stream, 4 - len(header))
        length = struct.unpack("=I", header)[0]
        if not 0 < length <= 64 * 1024:
            raise ValueError("Native request exceeds the control-message limit")
        try:
            message = json.loads(read_exact(input_stream, length))
            result = dispatch(resolver, message)
        except LaunchError as error:
            result = error.to_dict()
        except (OSError, ValueError, RuntimeError, KeyError, EOFError) as error:
            result = {"error": str(error), "code": "helper_error"}
        payload = json.dumps(result).encode("utf-8")
        output_stream.write(struct.pack("=I", len(payload)) + payload)
        output_stream.flush()
