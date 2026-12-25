"""Loopback-only gateway. Management and content capabilities are separate."""

from collections import deque
import hashlib
import hmac
import itertools
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from socketserver import TCPServer
import json
import os
import re
import secrets
import signal
import sys
import time
from urllib.parse import parse_qs, urlsplit
import webbrowser

from .api import OPERATION_PATHS, OPERATIONS, resolution
from .assets import ASSETS
from .resolver import ResolutionError, save_json
from .spec import SPEC
from .transform import css_urls, transform_page
from .uri import SCHEME, media_type, parse_uri


CONTENT_OPERATIONS = ("resolve", "resource", "view", "raw")
MANAGEMENT_BYTES = 1024 * 1024
DENIED = {"error": "Management access required"}
CONTENT_POLICY = ("sandbox allow-scripts allow-downloads allow-top-navigation-by-user-activation; default-src 'none'; "
                  "script-src {origin} 'unsafe-inline'; style-src {origin} 'unsafe-inline'; img-src {origin} data: blob:; "
                  "font-src {origin}; media-src {origin}; frame-src {origin}; connect-src {origin}")
# Representations with rewritten references. Everything else, and "raw", is served as the original bytes.
TRANSFORMS = {
    ("resource", "text/css"): css_urls,
    ("view", "text/css"): css_urls,
    ("view", "text/html"): transform_page,
}


def byte_range(value, length):
    """One HTTP byte range; None means ignore unsupported or malformed syntax."""
    match = re.fullmatch(r"bytes=([0-9]*)-([0-9]*)", value.strip(), re.IGNORECASE)
    if not match or not any(match.groups()):
        return None
    first, last = match.groups()
    # Range numbers can exceed platform integers. Values above the object length
    # only need a sentinel, including when padded with arbitrary leading zeros.
    def number(text):
        digits = text.lstrip("0") or "0"
        return length + 1 if len(digits) > 18 else int(digits)
    if first:
        start = number(first)
        end = number(last) if last else length - 1
        if last and end < start:
            return None
        if start >= length:
            raise ValueError("Unsatisfiable byte range")
        return start, min(end, length - 1)
    suffix = number(last)
    if not suffix or not length:
        raise ValueError("Unsatisfiable byte range")
    return max(0, length - suffix), length - 1


class Gateway(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True

    def server_bind(self):
        # HTTPServer normally performs a reverse-DNS lookup here. A loopback-only
        # helper does not need one, and macOS cold DNS lookups can delay startup.
        TCPServer.server_bind(self)
        self.server_name = "localhost"
        self.server_port = self.server_address[1]

    def __init__(self, resolver, port=SPEC["port"]):
        super().__init__(("127.0.0.1", port), Handler)
        self.resolver = resolver
        self.origin = "http://127.0.0.1:" + str(self.server_port)
        self.admin = secrets.token_urlsafe(32)
        self.view = secrets.token_urlsafe(32)
        self.settings_url = self.origin + "/#" + self.admin
        # For "Report a problem" in the settings page: memory only, and only fixed names and codes.
        self.problems = deque(maxlen=50)
        self.problem_numbers = itertools.count(1)

    def grant(self, origin):
        if not isinstance(origin, str):
            raise ValueError("Expected a website origin")
        with self.resolver.lock:
            epoch = self.resolver.origin_epochs.get(origin)
            if epoch is None:
                raise ValueError("This origin has not been granted provider access")
            # Re-adding a revoked origin must issue a fresh capability. Unrelated
            # provider edits preserve grants to origins that remained allowed.
            return hmac.new(self.admin.encode(), (origin + "\0" + epoch).encode(), hashlib.sha256).hexdigest()

    def content_url(self, uri, token=None, navigation=False):
        return self.origin + "/s/" + (token or self.view) + ("/view/" if navigation else "/resource/") + uri.cid + uri.suffix


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format, *args):
        # Paths contain bearer capabilities and must not be written to access logs.
        pass

    def response(self, status, content=b"", mime="application/json", headers=None):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "close")
        origin = self.headers.get("Origin")
        if origin == self.server.origin or origin in self.server.resolver.config.get("allowed_origins", []) or getattr(self, "opaque_content", False):
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
            self.send_header("Access-Control-Expose-Headers", "Accept-Ranges, Content-Range, X-T256-Source-CID, X-T256-Representation")
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(content)
        self.close_connection = True

    def record_problem(self, status, value):
        """Keep what failed, never which content, provider, path or website it was for."""
        path = urlsplit(self.path).path
        route = path.split("/")
        if path in OPERATION_PATHS:
            operation = path
        elif len(route) > 3 and route[1] == "s" and route[3] in CONTENT_OPERATIONS:
            operation = "content/" + route[3]
        else:
            return
        kind = sys.exc_info()[0]
        self.server.problems.append({
            "number": next(self.server.problem_numbers), "time": time.monotonic(), "operation": operation, "status": status,
            "code": value.get("code"), "kind": kind.__name__ if kind else None,
            "failures": [{"code": item.get("code")} for item in value.get("failures", [])]})

    def json(self, status, value):
        if status in (400, 404, 502):
            self.record_problem(status, value)
        self.response(status, json.dumps(value).encode("utf-8"))

    def valid_host(self):
        return self.headers.get("Host") == "127.0.0.1:" + str(self.server.server_port)

    def admin(self):
        origin = self.headers.get("Origin")
        return origin in (None, self.server.origin) and hmac.compare_digest(
            self.headers.get("Authorization", ""), "Bearer " + self.server.admin)

    def content_access(self, token):
        origin = self.headers.get("Origin")
        if hmac.compare_digest(token, self.server.view):
            return origin in (None, self.server.origin, "null")
        with self.server.resolver.lock:
            for allowed in self.server.resolver.origin_epochs:
                if hmac.compare_digest(token, self.server.grant(allowed)):
                    return origin in (None, allowed, "null")
        return False

    def do_OPTIONS(self):
        if not self.valid_host():
            return self.json(403, {"error": "Invalid loopback host"})
        origin = self.headers.get("Origin")
        if origin != self.server.origin and origin not in self.server.resolver.config.get("allowed_origins", []):
            return self.json(403, {"error": "Origin has not been granted provider access"})
        self.response(204, headers={"Access-Control-Allow-Methods": "GET, HEAD, POST, OPTIONS",
                                    "Access-Control-Allow-Headers": "Authorization, Content-Type, Range"})

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        if not self.valid_host():
            return self.json(403, {"error": "Invalid loopback host"})
        parts = urlsplit(self.path)
        if parts.path == "/health":
            return self.json(200, {"service": "t256-helper", "version": 1})
        if parts.path in ASSETS:
            return self.asset(ASSETS[parts.path])
        fields = {name: values[0] for name, values in parse_qs(parts.query).items()}
        operation = OPERATIONS.get(("GET", parts.path))
        if operation:
            return self.manage(operation, fields) if self.admin() else self.json(403, DENIED)
        route = parts.path.split("/")
        if len(route) < 4 or route[1] != "s" or not self.content_access(route[2]):
            return self.json(403, {"error": "A valid content access capability is required", "code": "expired_connection"})
        self.opaque_content = self.headers.get("Origin") == "null"
        self.content(route[2], route[3], route[4:], fields)

    def do_POST(self):
        if not self.valid_host() or not self.admin():
            return self.json(403, DENIED)
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= MANAGEMENT_BYTES:
                return self.json(413, {"error": "Invalid management request size"})
            fields = json.loads(self.rfile.read(length))
            if not isinstance(fields, dict):
                raise ValueError("Management requests must be JSON objects")
        except ValueError as error:
            return self.json(400, {"error": str(error)})
        operation = OPERATIONS.get(("POST", self.path))
        if not operation:
            return self.json(404, {"error": "Unknown management operation"})
        self.manage(operation, fields)

    def asset(self, asset):
        try:
            content, mime, headers = asset.response(self.headers.get("Accept-Language"))
        except FileNotFoundError:
            return self.json(404, {"error": "Asset not found"})
        self.response(200, content, mime, headers)

    def manage(self, operation, fields):
        try:
            self.json(200, operation.run(self.server, fields))
        except ResolutionError as error:
            self.unresolved(error)
        except (ValueError, KeyError, StopIteration) as error:
            self.json(400, {"error": str(error) or "Provider not found"})
        except (OSError, RuntimeError):
            self.json(502, {"error": operation.failure})

    def unresolved(self, error):
        auth = any(item.get("code") in ("auth_missing", "auth_unavailable", "http_401", "http_403") for item in error.failures)
        code = "auth_required" if auth else "provider_unavailable" if self.server.resolver.has_enabled_providers() else "missing_provider"
        self.json(404, {"error": str(error), "code": code, "failures": error.failures})

    def content(self, token, operation, rest, fields):
        try:
            if operation == "resolve" and not rest:
                result = resolution(self.server, fields.get("uri", ""))
                return self.json(200, {**result, "url": self.server.content_url(parse_uri(result["uri"]), token)})
            if operation == "resolve" or operation not in CONTENT_OPERATIONS or len(rest) != 1:
                return self.json(404, {"error": "Unknown content operation"})
            uri, content, _ = self.server.resolver.resolve(SCHEME + ":" + rest[0])
            self.representation(uri, content, token, operation)
        except ResolutionError as error:
            self.unresolved(error)
        except (ValueError, UnicodeError) as error:
            self.json(400, {"error": str(error), "code": "invalid_uri"})
        except (OSError, RuntimeError):
            self.json(502, {"error": "Provider retrieval failed", "code": "provider_error"})

    def representation(self, uri, content, token, operation):
        mime = media_type(uri)
        headers = {"X-T256-Source-CID": uri.cid}
        if mime in ("text/html", "image/svg+xml"):
            # Content has an opaque origin and cannot acquire management access.
            headers["Content-Security-Policy"] = CONTENT_POLICY.format(origin=self.server.origin)
        transform = TRANSFORMS.get((operation, mime))
        if transform:
            make_url = lambda item, navigation=False: self.server.content_url(item, token, navigation)
            headers["X-T256-Representation"] = "transformed"
            return self.response(200, transform(content.decode("utf-8-sig"), make_url).encode("utf-8"), mime + "; charset=utf-8", headers)
        headers.update({"X-T256-Representation": "original", "Accept-Ranges": "bytes"})
        # Resolve and verify the entire source before returning any slice.
        # HEAD ignores Range, and If-Range cannot match absent validators.
        if self.command == "GET" and self.headers.get("Range") and not self.headers.get("If-Range"):
            try:
                selected = byte_range(self.headers["Range"], len(content))
            except ValueError:
                headers["Content-Range"] = "bytes */" + str(len(content))
                return self.response(416, b"", mime, headers)
            if selected is not None:
                start, end = selected
                headers["Content-Range"] = f"bytes {start}-{end}/{len(content)}"
                return self.response(206, content[start:end + 1], mime, headers)
        self.response(200, content, mime, headers)


def serve(resolver, port=SPEC["port"], open_browser=False):
    server = Gateway(resolver, port)
    save_json(resolver.directory / "runtime.json", {"pid": os.getpid(), "origin": server.origin,
                                                  "settings_url": server.settings_url, "view": server.view,
                                                  "admin": server.admin})
    print("t256 helper listening at " + server.origin, flush=True)
    if open_browser:
        webbrowser.open(server.settings_url)
    def terminate(signum, frame):
        raise KeyboardInterrupt
    previous_signal = signal.signal(signal.SIGTERM, terminate)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
        runtime_path = resolver.directory / "runtime.json"
        try:
            if json.loads(runtime_path.read_text(encoding="utf-8"))["pid"] == os.getpid():
                runtime_path.unlink(missing_ok=True)
        except (OSError, ValueError, KeyError):
            pass
        signal.signal(signal.SIGTERM, previous_signal)
