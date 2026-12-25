"""Static files the helper serves without a capability: one table of URL path to file and policy."""

from dataclasses import dataclass
from pathlib import Path

from .i18n import LANGUAGES, negotiate, translate_html

WEB = Path(__file__).resolve().parents[1] / "web"
# Checkouts, packages and the public website share one layout, so relative imports work in each.
SITE = WEB.parents[1]
SITE_WEB = "/" + WEB.relative_to(SITE).as_posix() + "/"

MEDIA_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".png": "image/png",
}

HELPER_POLICY = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'"
# The settings page sends a problem report when the person presses Send.
SETTINGS_POLICY = HELPER_POLICY + "; connect-src 'self' https://subetha.us"
DEMO_POLICY = ("default-src 'self'; script-src 'self' blob: 'unsafe-inline'; img-src 'self' blob:; worker-src blob:; "
               "style-src 'self' 'unsafe-inline'; frame-ancestors 'none'")


@dataclass(frozen=True)
class Asset:
    file: Path
    policy: str = ""
    translated: bool = False

    def response(self, accept_language):
        """The body, media type and headers for this file."""
        content, headers = self.file.read_bytes(), {}
        if self.policy:
            headers["Content-Security-Policy"] = self.policy
        if self.translated:
            language = negotiate(accept_language)
            content = translate_html(content.decode("utf-8"), language).encode("utf-8")
            headers.update({"Content-Language": language, "Vary": "Accept-Language"})
        return content, MEDIA_TYPES[self.file.suffix], headers


# Used by the helper's own pages and by the resolver page, so served in both places.
SHARED = ("loader.mjs", "addresses.mjs", "i18n.mjs", "spec.mjs", "problem-reports.mjs", "problem-reports-config.mjs", "vendor/subetha/reports.js",
          *("locales/" + language + ".json" for language in LANGUAGES))
RESOLVER = ("resolver.mjs", "web-client.mjs", "protocol-handler.mjs", "connection-preference.mjs", "pwa.mjs", "icon-192.png", "icon-512.png")

ASSETS = {
    "/": Asset(WEB / "settings.html", SETTINGS_POLICY, translated=True),
    "/demo.html": Asset(WEB / "demo.html", DEMO_POLICY, translated=True),
    **{"/" + name: Asset(WEB / name, HELPER_POLICY) for name in ("settings.mjs", "demo.js", "loader.js", *SHARED)},
    **{SITE_WEB + name: Asset(WEB / name) for name in (*RESOLVER, *SHARED)},
    **{"/" + name: Asset(SITE / name) for name in (
        "resolve.html", "resolve.webmanifest", "implementations/ecmascript/cid.js", "implementations/ecmascript/uri.mjs")},
}
