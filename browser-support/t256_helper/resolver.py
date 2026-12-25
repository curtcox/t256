"""Provider configuration, provenance, bounded verified cache, and fallback."""

import json
import os
from pathlib import Path, PurePosixPath
import tempfile
import threading
import subprocess
import secrets
from concurrent.futures import Future
from copy import deepcopy
from http.client import HTTPException
from urllib.error import HTTPError, URLError

from .config import DEFAULT_CONFIG, validate_config
from .providers import ProviderError, build_index, retrieve, setting
from .uri import cid_uri, VerificationError, parse_uri


def save_json(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(value, stream, indent=2)
            stream.write("\n")
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


class ResolutionError(RuntimeError):
    def __init__(self, failures):
        self.failures = failures
        super().__init__("No selected provider returned matching content")


def failure_details(error):
    """Only fixed diagnostic text can cross the provider/browser boundary."""
    messages = {
        "provider_error": "Provider retrieval failed",
        "redirect_refused": "Provider redirected outside its allowed origin or supplied URL credentials",
        "size_mismatch": "Provider returned more bytes than the content identifier allows",
        "invalid_provider": "Provider URL is invalid",
        "path_escape": "File index points outside the selected provider",
        "auth_missing": "Selected credential environment variable is not set",
        "auth_unavailable": "Selected GitHub CLI login is unavailable; sign in and retry",
        "auth_requires_https": "Authenticated providers require HTTPS",
        "repository_unavailable": "Git could not read the selected repository or revision",
        "verification_failed": "Content did not match its identifier",
        "not_found": "Content or provider location was not found",
        "access_denied": "Provider access was denied",
        "timeout": "Provider retrieval timed out",
        "network_error": "Provider network connection failed",
        "invalid_data": "Provider data or file index is invalid",
    }
    if isinstance(error, HTTPError) and type(error.code) is int:
        status = error.code
        reason = {401: "Authentication was rejected", 403: "Access was denied or rate limited",
                  404: "Content was not found or repository access was not granted", 429: "Provider rate limit was reached",
                  451: "Content is unavailable for legal reasons"}.get(status, "Provider request failed")
        return {"code": "http_" + str(status), "status": status, "reason": "HTTP " + str(status) + ": " + reason}
    if isinstance(error, VerificationError): code = "verification_failed"
    elif isinstance(error, ProviderError): code = error.code if error.code in messages else "provider_error"
    elif isinstance(error, FileNotFoundError): code = "not_found"
    elif isinstance(error, PermissionError): code = "access_denied"
    elif isinstance(error, (TimeoutError, subprocess.TimeoutExpired)): code = "timeout"
    elif isinstance(error, URLError): code = "timeout" if isinstance(error.reason, TimeoutError) else "network_error"
    elif isinstance(error, HTTPException): code = "network_error"
    elif isinstance(error, ValueError): code = "invalid_data"
    else: code = "provider_error"
    return {"code": code, "reason": messages[code]}


def validate_index(mapping):
    if not isinstance(mapping, dict):
        raise ValueError("Index must map CIDs to relative filenames")
    for cid, path in mapping.items():
        if not isinstance(cid, str) or cid_uri(cid).cid != cid:
            raise ValueError("Index keys must be CIDs without a scheme or suffix")
        if not isinstance(path, str) or not path or PurePosixPath(path).is_absolute() or ".." in PurePosixPath(path).parts or "\\" in path or ":" in path:
            raise ValueError("Index paths must be relative and cannot escape the provider")
    return mapping


class Resolver:
    def __init__(self, directory):
        self.directory = Path(directory)
        self.config_path = self.directory / "config.json"
        self.cache = self.directory / "cache"
        self.lock = threading.RLock()
        self.generation = 0
        self.inflight = {}
        self.directory.mkdir(parents=True, exist_ok=True)
        if os.name != "nt":
            self.directory.chmod(0o700)
        if not self.config_path.exists():
            save_json(self.config_path, DEFAULT_CONFIG)
        self.config = validate_config(json.loads(self.config_path.read_text(encoding="utf-8")))
        self.origin_epochs = {origin: secrets.token_urlsafe(16) for origin in self.config.get("allowed_origins", [])}
        self.cache.mkdir(exist_ok=True)

    def configure(self, config):
        validate_config(config)
        with self.lock:
            save_json(self.config_path, config)
            self.origin_epochs = {origin: self.origin_epochs.get(origin, secrets.token_urlsafe(16))
                                  for origin in config.get("allowed_origins", [])}
            self.config = config
            self.generation += 1
            self.trim_cache(config["cache_bytes"])

    def has_enabled_providers(self):
        return any(setting(provider, "enabled") for provider in self.config["providers"])

    def index(self, identifier):
        provider = next(p for p in self.config["providers"] if p["id"] == identifier)
        result = build_index(provider, self.config["max_bytes"])
        with self.lock:
            save_json(self.directory / "indexes" / (identifier + ".json"), result)
            self.generation += 1
        return len(result)

    def load_index(self, identifier):
        path = self.directory / "indexes" / (identifier + ".json")
        return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}

    def import_index(self, identifier, mapping):
        if not any(p["id"] == identifier for p in self.config["providers"]):
            raise ValueError("Provider not found")
        validate_index(mapping)
        with self.lock:
            save_json(self.directory / "indexes" / (identifier + ".json"), mapping)
            self.generation += 1
        return len(mapping)

    def export_index(self, identifier):
        with self.lock:
            if not any(p["id"] == identifier for p in self.config["providers"]):
                raise ValueError("Provider not found")
            path = self.directory / "indexes" / (identifier + ".json")
            if not path.exists():
                raise ValueError("Index files or import an index before exporting")
            return validate_index(self.load_index(identifier))

    def resolve(self, value):
        uri = parse_uri(value)
        path = self.cache / uri.cid
        with self.lock:
            config = self.config
            if uri.length > config["max_bytes"]:
                raise ValueError("Content exceeds the configured size limit")
            if uri.inline is not None:
                return uri, uri.inline, {"provider": "inline", "cache": False, "failures": []}
            if path.exists():
                # Reverify on every read: a corrupt or replaced cache entry cannot be served.
                if path.stat().st_size == uri.length:
                    content = path.read_bytes()
                    try:
                        uri.verify(content)
                        os.utime(path, None)
                        return uri, content, {"provider": "cache", "cache": True, "failures": []}
                    except ValueError:
                        pass
                path.unlink()
            key = (self.generation, uri.cid)
            pending = self.inflight.get(key)
            owner = pending is None
            if owner:
                pending = self.inflight[key] = Future()
        if owner:
            try:
                pending.set_result(self.fetch(uri, config))
            except BaseException as error:
                # Every exit releases waiting requests, including interrupted work.
                pending.set_exception(error)
                raise
            finally:
                with self.lock:
                    del self.inflight[key]
        # Never wait while holding the cache/configuration lock. The result is
        # verified original bytes; each caller keeps its own interpretation suffix.
        content, provenance = pending.result()
        return uri, content, deepcopy(provenance)

    def fetch(self, uri, config):
        failures = []
        for provider in config["providers"]:
            if not setting(provider, "enabled"):
                continue
            try:
                content = retrieve(provider, uri, self.load_index(provider["id"]))
                uri.verify(content)
                with self.lock:
                    self.store(uri.cid, content, self.config["cache_bytes"])
                return content, {"provider": provider["id"], "cache": False, "failures": failures}
            except (OSError, ValueError, ProviderError, HTTPError, URLError, TimeoutError, subprocess.SubprocessError, HTTPException) as error:
                failures.append({"provider": provider["id"], **failure_details(error)})
        raise ResolutionError(failures)

    def store(self, cid, content, budget):
        # Verify on every cache write (PRINCIPLES.md §6.2), not only at download.
        uri = cid_uri(cid)
        if uri.cid != cid:
            raise ValueError("Cache key must be a bare CID")
        uri.verify(content)
        if len(content) > budget:
            return
        fd, temporary = tempfile.mkstemp(dir=self.cache, prefix=".pending-")
        try:
            with os.fdopen(fd, "wb") as stream:
                stream.write(content)
            os.replace(temporary, self.cache / cid)
        finally:
            if os.path.exists(temporary):
                os.unlink(temporary)
        self.trim_cache(budget)

    def cache_entries(self):
        return [p for p in self.cache.iterdir() if not p.name.startswith(".") and p.is_file()]

    def cache_stats(self):
        with self.lock:
            entries = self.cache_entries()
            return {"entries": len(entries), "bytes": sum(p.stat().st_size for p in entries),
                    "budget": self.config["cache_bytes"]}

    def clear_cache(self):
        with self.lock:
            entries = self.cache_entries()
            for entry in entries:
                entry.unlink()
            return len(entries)

    def trim_cache(self, budget):
        entries = sorted(self.cache_entries(), key=lambda p: p.stat().st_mtime)
        total = sum(p.stat().st_size for p in entries)
        for entry in entries:
            if total <= budget:
                break
            total -= entry.stat().st_size
            entry.unlink()
