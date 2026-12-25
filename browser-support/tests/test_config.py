import re
import unittest

from t256_helper import config as schema
from t256_helper.i18n import LANGUAGES, catalog
from t256_helper.providers import PROVIDER_TYPES

URL = "Provider URL must be an HTTP(S) base without credentials, query, or fragment"
REVISION = "Repository revision must be a nonempty string without a leading hyphen"
DIRECTORY = "Repository directory must be a relative path"
TIMEOUT = "Provider timeout must be between 0 and 3600 seconds"
VARIABLE = "Credential environment variable must be a portable variable name"
IDENTIFIER = "Provider IDs must be unique letters, digits, hyphens, or underscores"
ORIGIN = "Grant a specific HTTP(S) origin without a path or wildcard"
PROVIDERS = {
    "folder": {"id": "a", "type": "folder", "path": "/srv"},
    "http": {"id": "a", "type": "http", "url": "https://content.example"},
    "github": {"id": "a", "type": "github", "repo": "owner/repo"},
    "git": {"id": "a", "type": "git", "path": "/srv"},
}


def settings(*providers, **changes):
    return {**schema.DEFAULT_CONFIG, "providers": list(providers), **changes}


class SchemaTests(unittest.TestCase):
    def refused(self, message, config):
        with self.subTest(config=str(config)[:200]), self.assertRaises(ValueError) as failure:
            schema.validate_config(config)
        self.assertEqual(str(failure.exception), message)

    def test_defaults_and_every_type_are_accepted(self):
        schema.validate_config(schema.DEFAULT_CONFIG)
        self.assertEqual(set(PROVIDERS), set(PROVIDER_TYPES))
        for provider in PROVIDERS.values():
            schema.validate_config(settings(provider))

    def test_top_level_fields(self):
        for config in (None, [], {}, {"providers": {}}):
            self.refused("Configuration must contain a providers array", config)
        for version in (None, True, "1", 2):
            self.refused("Unsupported configuration version", settings(version=version))
        for name in ("max_bytes", "cache_bytes"):
            for size in (None, 0, -1, True, 1.5, "1"):
                self.refused(name + " must be a positive byte count", settings(**{name: size}))
        self.refused("allowed_origins must be an array", settings(allowed_origins="https://a.example"))
        self.refused("Origins must be strings", settings(allowed_origins=[5]))
        for origin in ("https://a.example/", "https://*.example", "https://u@a.example", "ftp://a.example", "null"):
            self.refused(ORIGIN, settings(allowed_origins=[origin]))

    def test_provider_fields(self):
        self.refused("Each provider must be an object", settings("folder"))
        self.refused(IDENTIFIER, settings(PROVIDERS["folder"], PROVIDERS["http"]))
        for kind in (None, [], "ftp"):
            self.refused("Unknown provider type", settings({"id": "a", "type": kind}))
        for kind, name, values, message in (
                ("folder", "id", (None, "", "a b", "é"), IDENTIFIER),
                ("folder", "path", (None, "", 5, "a\0b"), "Provider requires path"),
                ("http", "url", (None, ""), "Provider requires url"),
                ("http", "url", ("ftp://a.example", "https://u:p@a.example", "https://a.example?q=1", "https://a.example#f"), URL),
                ("github", "repo", (None, ""), "Provider requires repo"),
                ("github", "repo", ("owner", "owner/", "a/b/c"), "GitHub repository must be owner/repo"),
                ("github", "api_url", (None, 5), "Provider URLs must be strings"),
                ("github", "api_url", ("https://a.example?q=1",), URL),
                ("folder", "enabled", ("yes", 1, None), "enabled must be true or false"),
                ("github", "use_gh", ("yes",), "use_gh must be true or false"),
                ("http", "token_env", ("", "1A", "A-B", 5), VARIABLE),
                ("folder", "timeout", (0, -1, 3601, "1", True, float("nan")), TIMEOUT),
                ("git", "ref", ("", "-x", 5, "a\0b"), REVISION),
                ("github", "directory", ("/abs", "../up", "a\\b", "c:", 5), DIRECTORY)):
            for value in values:
                self.refused(message, settings({**PROVIDERS[kind], name: value}))

    def test_credentials_need_https(self):
        message = "Authenticated providers require HTTPS"
        self.refused(message, settings({**PROVIDERS["http"], "url": "http://a.example", "token_env": "TOKEN"}))
        self.refused(message, settings({**PROVIDERS["github"], "api_url": "http://a.example", "use_gh": True}))
        schema.validate_config(settings({**PROVIDERS["http"], "url": "http://a.example"}))

    def test_every_option_has_rules_and_every_message_is_translated(self):
        for kind in PROVIDER_TYPES.values():
            self.assertLessEqual({kind.location, *kind.options}, set(schema.PROVIDER_RULES))
        messages = {message for table in (schema.CONFIG_RULES, schema.PROVIDER_RULES, {"origin": schema.ORIGIN_RULES})
                    for rules in table.values() for _, message in rules}
        for language in LANGUAGES:
            patterns = [re.sub(r"\\{\w+\\}", ".+", re.escape(key)) for key in catalog(language)]
            for message in messages:
                self.assertTrue(any(re.fullmatch(pattern, message) for pattern in patterns), message)


if __name__ == "__main__":
    unittest.main()
