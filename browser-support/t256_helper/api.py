"""Management operations. Every one needs the settings capability, which the server checks first.

Each takes the running server and the request's fields, and returns the JSON reply.
"""

from dataclasses import dataclass
import platform
import time

from . import __version__
from .install import install, registration_status, uninstall
from .uri import media_type, parse_uri


def get_config(server, fields):
    return server.resolver.config


def set_config(server, fields):
    server.resolver.configure(fields)
    return {"saved": True}


def get_problems(server, fields):
    now = time.monotonic()
    problems = [{**{key: value for key, value in item.items() if key != "time"}, "seconds_ago": round(now - item["time"])}
                for item in list(server.problems)]
    return {"version": __version__, "python": platform.python_version(), "system": platform.system(), "problems": problems}


def get_cache(server, fields):
    return server.resolver.cache_stats()


def clear_cache(server, fields):
    return {"removed": server.resolver.clear_cache(), **server.resolver.cache_stats()}


def get_registration(server, fields):
    return registration_status(server.resolver)


def install_registration(server, fields):
    install(server.resolver, replace=bool(fields.get("replace", False)))
    return registration_status(server.resolver)


def uninstall_registration(server, fields):
    uninstall(server.resolver)
    return registration_status(server.resolver)


def export_index(server, fields):
    return server.resolver.export_index(fields.get("id", ""))


def build_index(server, fields):
    return {"indexed": server.resolver.index(fields["id"])}


def import_index(server, fields):
    return {"indexed": server.resolver.import_index(fields["id"], fields["mapping"])}


def grant(server, fields):
    return {"base": server.origin + "/s/" + server.grant(fields["origin"])}


def open_content(server, fields):
    return {"url": server.content_url(parse_uri(fields["uri"]), navigation=True)}


def check_content(server, fields):
    return resolution(server, fields["uri"])


def resolution(server, value):
    uri, _, provenance = server.resolver.resolve(value)
    return {"uri": uri.text, "length": uri.length, "type": media_type(uri), **provenance}


@dataclass(frozen=True)
class Operation:
    run: object
    failure: str = "Provider operation failed"


OPERATIONS = {
    ("GET", "/api/config"): Operation(get_config),
    ("POST", "/api/config"): Operation(set_config),
    ("GET", "/api/problems"): Operation(get_problems),
    ("GET", "/api/cache"): Operation(get_cache),
    ("POST", "/api/cache/clear"): Operation(clear_cache),
    ("GET", "/api/registration"): Operation(get_registration),
    ("POST", "/api/registration/install"): Operation(install_registration),
    ("POST", "/api/registration/uninstall"): Operation(uninstall_registration),
    ("GET", "/api/index"): Operation(export_index, failure="Index could not be read"),
    ("POST", "/api/index"): Operation(build_index),
    ("POST", "/api/import-index"): Operation(import_index),
    ("POST", "/api/grant"): Operation(grant),
    ("POST", "/api/open"): Operation(open_content),
    ("POST", "/api/check"): Operation(check_content),
}
# Fixed names, so these may appear in a problem report.
OPERATION_PATHS = frozenset(path for _, path in OPERATIONS)
