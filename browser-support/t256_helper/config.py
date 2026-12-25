"""The settings file: its defaults, and one declarative rule list for each field."""

from pathlib import PurePosixPath
import re
from urllib.parse import urlsplit

from .providers import PROVIDER_TYPES, setting
from .spec import SPEC


DEFAULT_CONFIG = {
    "version": 1,
    "max_bytes": SPEC["limits"]["content_bytes"],
    "cache_bytes": SPEC["limits"]["cache_bytes"],
    "allowed_origins": [],
    "providers": [{**SPEC["default_provider"], "enabled": True}],
}


def is_text(value):
    return isinstance(value, str)


def is_flag(value):
    return type(value) is bool


def is_location(value):
    return is_text(value) and value != "" and "\0" not in value


def is_byte_count(value):
    return type(value) is int and value > 0


def is_timeout(value):
    return type(value) in (float, int) and 0 < value <= SPEC["limits"]["provider_timeout_seconds"]


def is_identifier(value):
    return is_text(value) and re.fullmatch(r"[A-Za-z0-9_-]+", value) is not None


def is_variable_name(value):
    return is_text(value) and re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", value) is not None


def is_repository(value):
    parts = value.split("/")
    return len(parts) == 2 and all(parts)


def is_revision(value):
    return is_location(value) and not value.startswith("-")


def is_relative_directory(value):
    return (is_text(value) and not PurePosixPath(value).is_absolute() and ".." not in PurePosixPath(value).parts
            and not any(char in value for char in ("\\", ":", "\0")))


def http_parts(value):
    """The parts of an HTTP(S) URL without credentials, or None. A malformed port raises its own ValueError."""
    url = urlsplit(value)
    if (url.scheme not in ("http", "https") or not url.hostname or url.username is not None or url.password is not None
            or "\0" in value or any(char.isspace() for char in value)):
        return None
    url.port  # Reading it raises for a malformed or out-of-range port.
    return url


def is_http_base(value):
    url = http_parts(value)
    return url is not None and not url.query and not url.fragment


def is_http_origin(value):
    url = http_parts(value)
    return url is not None and value == url.scheme + "://" + url.netloc and "*" not in value


# Each field has (test, message) rules, tried in order. The messages are also keys of web/locales.
CONFIG_RULES = {
    "providers": [(lambda value: isinstance(value, list), "Configuration must contain a providers array")],
    "version": [(lambda value: type(value) is int and value == DEFAULT_CONFIG["version"], "Unsupported configuration version")],
    "max_bytes": [(is_byte_count, "max_bytes must be a positive byte count")],
    "cache_bytes": [(is_byte_count, "cache_bytes must be a positive byte count")],
    "allowed_origins": [(lambda value: isinstance(value, list), "allowed_origins must be an array")],
}
ORIGIN_RULES = [
    (is_text, "Origins must be strings"),
    (is_http_origin, "Grant a specific HTTP(S) origin without a path or wildcard"),
]
HTTP_BASE = (is_http_base, "Provider URL must be an HTTP(S) base without credentials, query, or fragment")
PROVIDER_RULES = {
    "path": [(is_location, "Provider requires path")],
    "url": [(is_location, "Provider requires url"), HTTP_BASE],
    "repo": [(is_location, "Provider requires repo"), (is_repository, "GitHub repository must be owner/repo")],
    "enabled": [(is_flag, "enabled must be true or false")],
    "use_gh": [(is_flag, "use_gh must be true or false")],
    "token_env": [(is_variable_name, "Credential environment variable must be a portable variable name")],
    "api_url": [(is_text, "Provider URLs must be strings"), HTTP_BASE],
    "timeout": [(is_timeout, "Provider timeout must be between 0 and " + str(SPEC["limits"]["provider_timeout_seconds"]) + " seconds")],
    "ref": [(is_revision, "Repository revision must be a nonempty string without a leading hyphen")],
    "directory": [(is_relative_directory, "Repository directory must be a relative path")],
}
# Checked in any provider that has them, even where the type ignores them.
COMMON_FIELDS = ("enabled", "use_gh", "token_env", "timeout")


def check(value, rules):
    for accepts, message in rules:
        if not accepts(value):
            raise ValueError(message)


def validate_provider(provider, ids):
    if not isinstance(provider, dict):
        raise ValueError("Each provider must be an object")
    if not is_identifier(provider.get("id")) or provider["id"] in ids:
        raise ValueError("Provider IDs must be unique letters, digits, hyphens, or underscores")
    if not is_text(provider.get("type")) or provider["type"] not in PROVIDER_TYPES:
        raise ValueError("Unknown provider type")
    kind = PROVIDER_TYPES[provider["type"]]
    check(provider.get(kind.location), PROVIDER_RULES[kind.location])
    for name in dict.fromkeys(COMMON_FIELDS + kind.options):
        if name in provider:
            check(provider[name], PROVIDER_RULES[name])
    authenticated = provider.get("token_env") or "use_gh" in kind.options and setting(provider, "use_gh")
    server = provider.get("url") if kind.location == "url" else setting(provider, "api_url") if "api_url" in kind.options else None
    if authenticated and server is not None and urlsplit(server).scheme != "https":
        raise ValueError("Authenticated providers require HTTPS")


def validate_config(config):
    if not isinstance(config, dict):
        config = {}
    for name, rules in CONFIG_RULES.items():
        check(config.get(name, [] if name == "allowed_origins" else None), rules)
    ids = set()
    for provider in config["providers"]:
        validate_provider(provider, ids)
        ids.add(provider["id"])
    for origin in config.get("allowed_origins", []):
        check(origin, ORIGIN_RULES)
    return config
