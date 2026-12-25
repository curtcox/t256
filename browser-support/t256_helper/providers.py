"""Read-only content providers. Credentials never leave the selected origin."""

from dataclasses import dataclass
import os
from pathlib import Path
import subprocess
import threading
import shutil
from urllib.parse import quote, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from .spec import SPEC
from .uri import compute_cid


def setting(provider, name):
    """A provider's own value for an option, or the shared default."""
    return provider.get(name, SPEC["provider_defaults"][name])


class ProviderError(RuntimeError):
    def __init__(self, message, code="provider_error"):
        self.code = code
        super().__init__(message)


class SameOriginRedirects(HTTPRedirectHandler):
    def redirect_request(self, request, fp, code, msg, headers, new_url):
        old, new = urlsplit(request.full_url), urlsplit(new_url)
        origin = lambda url: (url.scheme, url.hostname, url.port if url.port is not None else (443 if url.scheme == "https" else 80))
        if origin(old) != origin(new) or new.username is not None or new.password is not None:
            raise ProviderError("Cross-origin redirect refused", "redirect_refused")
        return super().redirect_request(request, fp, code, msg, headers, new_url)


def read_bounded(stream, limit):
    chunks, total = [], 0
    while True:
        chunk = stream.read(min(65536, limit - total + 1))
        if not chunk:
            return b"".join(chunks)
        total += len(chunk)
        if total > limit:
            raise ProviderError("Provider returned more bytes than allowed", "size_mismatch")
        chunks.append(chunk)


def get_url(url, limit, timeout, headers=None):
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname or parts.username is not None or parts.password is not None:
        raise ProviderError("Provider must use an HTTP(S) URL without embedded credentials", "invalid_provider")
    request_headers = {"User-Agent": "t256-helper/0.1", "Accept-Encoding": "identity"}
    request_headers.update(headers or {})
    with build_opener(SameOriginRedirects()).open(Request(url, headers=request_headers), timeout=timeout) as response:
        return read_bounded(response, limit)


def inside(root, relative):
    root = Path(root).expanduser().resolve()
    target = (root / relative).resolve()
    try:
        target.relative_to(root)
    except ValueError:
        raise ProviderError("Path escapes the selected provider directory", "path_escape")
    return target


def github_headers(provider):
    headers = {"Accept": "application/vnd.github.raw+json", "X-GitHub-Api-Version": "2022-11-28"}
    token = os.environ.get(provider.get("token_env", "GH_TOKEN"))
    if provider.get("token_env") and not token:
        raise ProviderError("Provider credential environment variable is not set", "auth_missing")
    host = urlsplit(setting(provider, "api_url")).hostname
    if not token and setting(provider, "use_gh"):
        executable = shutil.which("gh")
        if not executable:
            executable = next((path for path in ("/opt/homebrew/bin/gh", "/usr/local/bin/gh") if Path(path).is_file()), "gh")
        try:
            result = subprocess.run([executable, "auth", "token", "--hostname", "github.com" if host == "api.github.com" else host],
                                    capture_output=True, encoding="utf-8", timeout=setting(provider, "timeout"))
        except (OSError, subprocess.SubprocessError):
            raise ProviderError("GitHub CLI login is unavailable", "auth_unavailable") from None
        if result.returncode != 0 or not result.stdout.strip():
            raise ProviderError("GitHub CLI login is unavailable", "auth_unavailable")
        token = result.stdout.strip()
    if token:
        if urlsplit(setting(provider, "api_url")).scheme != "https":
            raise ProviderError("Authenticated GitHub providers require HTTPS", "auth_requires_https")
        headers["Authorization"] = "Bearer " + token
    return headers


def git_output(provider, args, limit=None):
    command = ["git", "-C", str(Path(provider["path"]).expanduser()), *args]
    with subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as process:
        timer = threading.Timer(setting(provider, "timeout"), process.kill)
        timer.start()
        try:
            # stdout is drained before waiting; cap file reads independently of repository size.
            result = read_bounded(process.stdout, limit) if limit is not None else process.stdout.read()
            if process.wait(timeout=setting(provider, "timeout")):
                raise ProviderError("Git could not read the selected repository revision", "repository_unavailable")
            return result
        except BaseException:
            process.kill()
            process.wait()
            raise
        finally:
            timer.cancel()


def cid_path(provider, uri, index):
    """Where a repository keeps a CID: its index entry, or the CID in the chosen directory."""
    return index.get(uri.cid, "/".join(filter(None, [setting(provider, "directory").strip("/"), uri.cid])))


def retrieve_folder(provider, uri, index):
    with inside(provider["path"], index.get(uri.cid, uri.cid)).open("rb") as stream:
        return read_bounded(stream, uri.length)


def retrieve_http(provider, uri, index):
    base = provider["url"].rstrip("/")
    # Retrieval uses the CID alone; interpretation of compound suffixes is local.
    headers = {}
    if provider.get("token_env"):
        token = os.environ.get(provider["token_env"])
        if not token:
            raise ProviderError("Provider credential environment variable is not set", "auth_missing")
        if urlsplit(base).scheme != "https":
            raise ProviderError("Authenticated providers require HTTPS", "auth_requires_https")
        headers["Authorization"] = "Bearer " + token
    return get_url(base + "/" + uri.cid, uri.length, setting(provider, "timeout"), headers)


def retrieve_github(provider, uri, index):
    owner, repo = provider["repo"].split("/")
    url = (setting(provider, "api_url").rstrip("/") + "/repos/" + quote(owner, safe="") + "/" + quote(repo, safe="")
           + "/contents/" + quote(cid_path(provider, uri, index), safe="/"))
    if setting(provider, "ref") != "HEAD":
        url += "?" + urlencode({"ref": provider["ref"]})
    return get_url(url, uri.length, setting(provider, "timeout"), github_headers(provider))


def retrieve_git(provider, uri, index):
    return git_output(provider, ["show", setting(provider, "ref") + ":" + cid_path(provider, uri, index)], uri.length)


def index_folder(provider, max_bytes):
    result = {}
    root = Path(provider["path"]).expanduser().resolve()
    for target in sorted(root.rglob("*")):
        if not target.is_file() or target.is_symlink() or target.stat().st_size > max_bytes:
            continue
        relative = target.relative_to(root).as_posix()
        with inside(root, relative).open("rb") as stream:
            result[compute_cid(read_bounded(stream, max_bytes))] = relative
    return result


def index_git(provider, max_bytes):
    result = {}
    # Without a chosen directory the whole revision is indexed, not only the default one.
    directory = provider.get("directory", "")
    files = git_output(provider, ["ls-tree", "-r", "-z", setting(provider, "ref"), "--", *([directory] if directory else [])])
    for entry in files.split(b"\0"):
        if not entry:
            continue
        metadata, name = entry.split(b"\t", 1)
        if not metadata.startswith(b"100"):
            continue
        relative = name.decode("utf-8")
        try:
            data = git_output(provider, ["show", setting(provider, "ref") + ":" + relative], max_bytes)
        except ProviderError:
            continue
        result[compute_cid(data)] = relative
    return result


@dataclass(frozen=True)
class ProviderType:
    """One entry of provider_types in spec.json, with the functions that implement it."""
    label: str
    location: str
    options: tuple
    indexable: bool
    importable: bool
    retrieve: object
    build_index: object = None


# To add a provider type, declare it in spec.json and name its functions here.
IMPLEMENTATIONS = {
    "folder": {"retrieve": retrieve_folder, "build_index": index_folder},
    "http": {"retrieve": retrieve_http},
    "github": {"retrieve": retrieve_github},
    "git": {"retrieve": retrieve_git, "build_index": index_git},
}
PROVIDER_TYPES = {name: ProviderType(**{**entry, "options": tuple(entry["options"])}, **IMPLEMENTATIONS[name]) for name, entry in SPEC["provider_types"].items()}


def retrieve(provider, uri, index):
    return PROVIDER_TYPES[provider["type"]].retrieve(provider, uri, index)


def build_index(provider, max_bytes):
    kind = PROVIDER_TYPES[provider["type"]]
    if not kind.indexable:
        raise ProviderError("Use a local clone to index arbitrary repository filenames, or import a CID manifest")
    return kind.build_index(provider, max_bytes)
