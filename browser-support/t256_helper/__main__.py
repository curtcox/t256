"""Run with python3 browser-support/run.py, or python3 -m t256_helper."""

import argparse
from copy import deepcopy
import json
import os
from pathlib import Path
import signal
import subprocess
import sys

from . import desktop, install, server
from .providers import PROVIDER_TYPES
from .resolver import Resolver, save_json
from .spec import SPEC


def default_directory():
    if os.environ.get("T256_HOME"):
        return Path(os.environ["T256_HOME"]).expanduser()
    if sys.platform == "darwin":
        return Path.home() / "Library/Application Support/t256"
    if sys.platform == "win32":
        return Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "t256"
    return Path(os.environ.get("XDG_CONFIG_HOME", str(Path.home() / ".config"))) / "t256"


# One function for each command, given the resolver and the parsed arguments.

def show_config(resolver, args):
    print(json.dumps(resolver.config, indent=2))


def add_provider(resolver, args):
    kind = PROVIDER_TYPES[args.type]
    options = {name: getattr(args, name) for name in kind.options if getattr(args, name) is not None}
    provider = {"id": args.id, "type": args.type, kind.location: args.location, "enabled": True, **options}
    configure(resolver, providers=[*resolver.config["providers"], provider])
    print("Added provider " + args.id)


def remove_provider(resolver, args):
    configure(resolver, providers=[provider for provider in resolver.config["providers"] if provider["id"] != args.id])


def set_enabled(resolver, args):
    providers = deepcopy(resolver.config["providers"])
    next(provider for provider in providers if provider["id"] == args.id)["enabled"] = args.command == "enable"
    configure(resolver, providers=providers)


def allow_origin(resolver, args):
    origins = resolver.config["allowed_origins"]
    configure(resolver, allowed_origins=origins if args.origin in origins else [*origins, args.origin])
    print("Granted provider read access to " + args.origin)


def configure(resolver, **changes):
    resolver.configure({**deepcopy(resolver.config), **changes})


def index_provider(resolver, args):
    print("Indexed " + str(resolver.index(args.id)) + " CIDs")


def import_index(resolver, args):
    print("Imported " + str(resolver.import_index(args.id, json.loads(args.file.read_text(encoding="utf-8")))) + " CIDs")


def export_index(resolver, args):
    mapping = resolver.export_index(args.id)
    save_json(args.output, mapping)
    print("Exported " + str(len(mapping)) + " CIDs")


def resolve(resolver, args):
    uri, data, provenance = resolver.resolve(args.uri)
    if args.output:
        args.output.write_bytes(data)
    print(json.dumps({"uri": uri.text, "length": uri.length, **provenance}, indent=2))


def serve(resolver, args):
    server.serve(resolver, args.port, args.open)


def open_uri(resolver, args):
    desktop.open_uri(resolver, args.uri, verify=args.verify)


def native_host(resolver, args):
    desktop.native_host(resolver)


def open_settings(resolver, args):
    desktop.launch_browser(desktop.ensure_gateway(resolver)["settings_url"])


def stop(resolver, args):
    os.kill(desktop.running_gateway(resolver)["pid"], signal.SIGTERM)
    print("Stopped the helper")


def install_helper(resolver, args):
    install.install(resolver, args.browser, args.extension_id, replace=args.replace)


def uninstall_helper(resolver, args):
    install.uninstall(resolver)


def show_status(resolver, args):
    print(json.dumps(install.registration_status(resolver), indent=2))


def parser():
    parser = argparse.ArgumentParser(description="Resolve verified t256 content using your selected providers")
    parser.add_argument("--state", type=Path, default=default_directory(), help="Settings and cache directory")
    commands = parser.add_subparsers(dest="command", required=True)

    def command(name, run, **options):
        added = commands.add_parser(name, **options)
        added.set_defaults(run=run)
        return added

    command("init", show_config, help="Create a private settings directory with Hashbin as a provider")
    command("config", show_config, help="Show provider configuration (credentials remain in environment variables)")
    add = command("add", add_provider, help="Add a content provider")
    add.add_argument("id")
    add.add_argument("type", choices=list(PROVIDER_TYPES))
    add.add_argument("location", help="Folder, base URL, owner/repo, or local Git clone")
    add.add_argument("--ref", default=SPEC["provider_defaults"]["ref"])
    add.add_argument("--directory", default=SPEC["provider_defaults"]["directory"])
    add.add_argument("--token-env", help="Name of a credential environment variable; never its value")
    add.add_argument("--use-gh", action="store_true", help="Use GitHub CLI login for a GitHub provider")
    add.add_argument("--api-url", default=SPEC["provider_defaults"]["api_url"], help="GitHub API base (supports Enterprise)")
    for name, run in (("remove", remove_provider), ("enable", set_enabled), ("disable", set_enabled), ("index", index_provider)):
        command(name, run).add_argument("id")
    imported = command("import-index", import_index, help="Import a JSON object mapping CIDs to relative provider paths")
    imported.add_argument("id")
    imported.add_argument("file", type=Path)
    exported = command("export-index", export_index, help="Export a portable CID-to-path index for another provider")
    exported.add_argument("id")
    exported.add_argument("--output", type=Path, required=True)
    allow = command("allow", allow_origin, help="Grant a website origin read access to selected provider content")
    allow.add_argument("origin")
    fetch = command("resolve", resolve, help="Resolve and verify content")
    fetch.add_argument("uri")
    fetch.add_argument("--output", type=Path, help="Write verified bytes to this file")
    listen = command("serve", serve, help="Start the local resolver and settings page")
    listen.add_argument("--port", type=int, default=SPEC["port"])
    listen.add_argument("--open", action="store_true", help="Open the settings page")
    opened = command("open", open_uri, help="Open a t256 URI in the local browser gateway")
    opened.add_argument("uri")
    opened.add_argument("--verify", action="store_true", help="Verify provider resolution before opening the browser")
    native = command("native", native_host, help="Browser native messaging host")
    native.add_argument("browser_args", nargs=argparse.REMAINDER, help=argparse.SUPPRESS)
    command("settings", open_settings, help="Open settings, starting the helper if necessary")
    command("stop", stop, help="Stop the running helper")
    registered = command("install", install_helper, help="Install per-user t256 scheme registration")
    registered.add_argument("--browser", choices=["chrome", "edge", "brave", "opera", "firefox"])
    registered.add_argument("--extension-id", help="Also register a browser native messaging host")
    registered.add_argument("--replace", action="store_true", help="Overwrite an existing per-user t256 registration")
    command("uninstall", uninstall_helper, help="Remove registrations created by this helper")
    command("status", show_status, help="Show per-user OS registration status")
    return parser


def main():
    args = parser().parse_args()
    try:
        args.run(Resolver(args.state), args)
    except (OSError, ValueError, StopIteration, RuntimeError, subprocess.SubprocessError) as error:
        code = getattr(error, "code", None)
        prefix = f"t256 [{code}]: " if code else "t256: "
        print(prefix + (str(error) or "Provider not found"), file=sys.stderr)
        for failure in getattr(error, "failures", ()):
            print(f"  {failure.get('provider', 'provider')}: {failure.get('reason', 'Provider retrieval failed')}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
