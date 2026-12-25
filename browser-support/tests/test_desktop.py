import io
import json
from pathlib import Path
import struct
import tempfile
import sys
import os
import signal
import subprocess
import time
import unittest
from unittest.mock import patch

from urllib.error import HTTPError

from t256_helper.desktop import LaunchError, dispatch, native_host, open_uri, running_gateway, ENTRY
from t256_helper.install import launcher_text, native_manifest, install, registration_status, uninstall
from t256_helper.resolver import ResolutionError, Resolver
from t256_helper.uri import compute_cid


class DesktopTests(unittest.TestCase):
    def test_native_framing_and_error_response(self):
        requests = [{"action": "settings"}, {"action": "unexpected"}]
        incoming = b"".join(struct.pack("=I", len(payload)) + payload for payload in (json.dumps(value).encode() for value in requests))
        output = io.BytesIO()
        with patch('t256_helper.desktop.ensure_gateway', return_value={"settings_url": "http://127.0.0.1:25600/#test-key"}):
            native_host(None, io.BytesIO(incoming), output)
        output.seek(0)
        length = struct.unpack("=I", output.read(4))[0]
        self.assertEqual(json.loads(output.read(length))["url"], "http://127.0.0.1:25600/#test-key")
        length = struct.unpack("=I", output.read(4))[0]
        self.assertIn("error", json.loads(output.read(length)))

    def test_native_oversized_control_message(self):
        with self.assertRaises(ValueError):
            native_host(None, io.BytesIO(struct.pack("=I", 100000)), io.BytesIO())

    def test_cli_accepts_browser_supplied_native_arguments(self):
        from t256_helper.__main__ import main
        with tempfile.TemporaryDirectory() as directory:
            with patch.object(sys, 'argv', ['run.py', '--state', directory, 'native', 'chrome-extension://' + 'a' * 32 + '/', '--parent-window=0']), patch('t256_helper.desktop.native_host') as host:
                self.assertEqual(main(), 0)
                host.assert_called_once()

    def test_cli_exports_index_to_selected_file(self):
        from t256_helper.__main__ import main
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory); folder = root / "files"; folder.mkdir()
            content = b"repository index export fixture" * 4
            (folder / "article.txt").write_bytes(content)
            resolver = Resolver(root / "state")
            config = dict(resolver.config)
            config["providers"] = [{"id": "articles", "type": "folder", "path": str(folder)}]
            resolver.configure(config); resolver.index("articles")
            output = root / "export/cids.json"
            with patch.object(sys, "argv", ["run.py", "--state", str(resolver.directory), "export-index", "articles", "--output", str(output)]), patch("sys.stdout", io.StringIO()):
                self.assertEqual(main(), 0)
            self.assertEqual(json.loads(output.read_text(encoding="utf-8")), {compute_cid(content): "article.txt"})

    def test_native_process_starts_and_reuses_gateway(self):
        with tempfile.TemporaryDirectory() as directory:
            payload = json.dumps({"action": "settings"}).encode()
            packet = struct.pack("=I", len(payload)) + payload
            command = [sys.executable, str(ENTRY), "--state", directory, "native", "chrome-extension://" + "a" * 32 + "/", "--parent-window=0"]
            runtime = None
            try:
                first = subprocess.run(command, input=packet, capture_output=True, timeout=45, check=True)
                length = struct.unpack("=I", first.stdout[:4])[0]
                result = json.loads(first.stdout[4:4 + length])
                if 'error' in result:
                    log = Path(directory) / 'helper.log'
                    self.fail(str(result['error']) + '\n' + (log.read_text(encoding="utf-8") if log.exists() else 'No helper log'))
                self.assertIn("/#", result["url"])
                runtime = json.loads((Path(directory) / "runtime.json").read_text(encoding="utf-8"))
                second = subprocess.run(command, input=packet, capture_output=True, timeout=45, check=True)
                self.assertEqual(first.stdout, second.stdout)
                self.assertEqual(runtime["pid"], json.loads((Path(directory) / "runtime.json").read_text(encoding="utf-8"))["pid"])
            finally:
                if runtime:
                    os.kill(runtime["pid"], signal.SIGTERM)
                    for _ in range(100):
                        try:
                            (Path(directory) / 'helper.log').unlink(missing_ok=True)
                            break
                        except PermissionError:
                            time.sleep(0.02)
                    if sys.platform != "win32":
                        for _ in range(50):
                            if not (Path(directory) / "runtime.json").exists(): break
                            time.sleep(0.02)

    @unittest.skipUnless(sys.platform == 'darwin', 'AppleScript compilation requires macOS')
    def test_macos_app_compiles_without_changing_os_registration(self):
        import plistlib
        run = subprocess.run
        def without_registration(command, *args, **kwargs):
            if command[0].endswith('/lsregister'):
                return subprocess.CompletedProcess(command, 0)
            return run(command, *args, **kwargs)
        with tempfile.TemporaryDirectory() as directory:
            resolver = Resolver(directory)
            with patch('t256_helper.install.subprocess.run', side_effect=without_registration):
                install(resolver)
                info = Path(directory) / 'launchers/t256 Helper.app/Contents/Info.plist'
                with info.open('rb') as stream: properties = plistlib.load(stream)
                self.assertEqual(properties['CFBundleURLTypes'][0]['CFBundleURLSchemes'], ['t256'])
                uninstall(resolver)
                self.assertFalse(info.exists())

    def test_native_manifests_scope_extension_access(self):
        manifest = native_manifest("chrome", "a" * 32, "/tmp/native-host")
        self.assertEqual(manifest["allowed_origins"], ["chrome-extension://" + "a" * 32 + "/"])
        self.assertEqual(native_manifest("firefox", "t256@256t.org", "/tmp/host")["allowed_extensions"], ["t256@256t.org"])
        with self.assertRaises(ValueError): native_manifest("chrome", "*", "/tmp/native-host")

    def test_launcher_quoting(self):
        text = launcher_text("/Python executable", "/project's folder/run.py", "/state folder", "native")
        self.assertIn(' "$@"', text)
        self.assertIn("'\"'\"'", text)
        self.assertIn('"C:\\Program Files\\Python\\python.exe"', launcher_text("C:\\Program Files\\Python\\python.exe", "C:\\app\\run.py", "C:\\state", "native", True))
        with self.assertRaises(ValueError): launcher_text("python", "%bad%/run.py", "state", "native", True)

    def test_imported_repository_manifest_and_escape_rejection(self):
        with tempfile.TemporaryDirectory() as directory:
            resolver = Resolver(directory)
            config = dict(resolver.config); config["providers"] = [{"id": "repo", "type": "github", "repo": "owner/repo"}]
            resolver.configure(config)
            cid = compute_cid(b"repository content" * 8)
            self.assertEqual(resolver.import_index("repo", {cid: "articles/example.md"}), 1)
            self.assertEqual(resolver.load_index("repo")[cid], "articles/example.md")
            with self.assertRaises(ValueError): resolver.import_index("repo", {cid: "../secret"})

    def test_launch_feedback_distinguishes_failure_modes_and_destinations(self):
        with tempfile.TemporaryDirectory() as directory:
            resolver = Resolver(directory)
            inline_uri = "t256:" + compute_cid(b"hello") + ".txt"
            hashed_content = b"launch-feedback-content-" + b"z" * 100
            hashed_uri = "t256:" + compute_cid(hashed_content) + ".txt"
            runtime = {
                "origin": "http://127.0.0.1:25600",
                "view": "view-token",
                "admin": "admin-token",
                "settings_url": "http://127.0.0.1:25600/#admin-token",
            }
            # 1. Invalid URI
            with self.assertRaises(LaunchError) as invalid:
                open_uri(resolver, "t256://bad")
            self.assertEqual(invalid.exception.code, "invalid_uri")

            # 2. Missing enabled provider (non-inline, uncached)
            disabled = dict(resolver.config)
            disabled["providers"] = [{"id": "hashbin", "type": "http", "url": "https://256t.us", "enabled": False}]
            resolver.configure(disabled)
            with self.assertRaises(LaunchError) as missing:
                open_uri(resolver, hashed_uri)
            self.assertEqual(missing.exception.code, "missing_provider")

            # Inline still succeeds with no enabled providers; destination='extension' skips OS browser launch.
            opened = []
            with patch("t256_helper.desktop.ensure_gateway", return_value=runtime):
                result = dispatch(resolver, {"action": "open", "uri": inline_uri, "destination": "extension"}, opener=lambda u: opened.append(u) or True)
                self.assertEqual(result["destination"], "extension")
                self.assertEqual(opened, [])
                # OS browser fallback launches via opener.
                fallback = dispatch(resolver, {"action": "open", "uri": inline_uri, "destination": "browser"}, opener=lambda u: opened.append(u) or True)
                self.assertEqual(fallback["destination"], "browser")
                self.assertEqual(len(opened), 1)
                # 3. Blocked browser launch
                with self.assertRaises(LaunchError) as blocked:
                    open_uri(resolver, inline_uri, destination="browser", opener=lambda _: False)
                self.assertEqual(blocked.exception.code, "browser_launch_blocked")
                self.assertNotIn("view-token", str(blocked.exception))

            # 4. Missing provider authentication on verify=True
            authed = dict(resolver.config)
            authed["providers"] = [{"id": "private", "type": "github", "repo": "owner/repo", "token_env": "MISSING_T256_TEST_TOKEN", "enabled": True}]
            resolver.configure(authed)
            auth_err = ResolutionError([{"provider": "private", "code": "auth_missing", "reason": "Selected credential environment variable is not set"}])
            with patch.object(resolver, "resolve", side_effect=auth_err):
                with self.assertRaises(LaunchError) as auth:
                    open_uri(resolver, hashed_uri, verify=True)
                self.assertEqual(auth.exception.code, "auth_required")
                self.assertEqual(auth.exception.failures[0]["code"], "auth_missing")

            # An enabled provider without the content is not a missing provider.
            absent = ResolutionError([{"provider": "private", "code": "not_found", "reason": "Content or provider location was not found"}])
            with patch.object(resolver, "resolve", side_effect=absent), self.assertRaises(LaunchError) as unavailable:
                open_uri(resolver, hashed_uri, verify=True)
            self.assertEqual(unavailable.exception.code, "provider_unavailable")

            # 5. Expired helper connection (HTTP 403 on runtime validation & grant)
            (Path(directory) / "runtime.json").write_text(json.dumps(runtime), encoding="utf-8")
            forbidden = HTTPError(runtime["origin"] + "/api/config", 403, "Forbidden", {}, None)
            with patch("t256_helper.desktop.urlopen", side_effect=forbidden):
                with self.assertRaises(LaunchError) as expired:
                    running_gateway(resolver)
                self.assertEqual(expired.exception.code, "expired_connection")

            # 6. Native framing preserves typed LaunchError code and failures
            incoming = json.dumps({"action": "open", "uri": "t256://bad"}).encode()
            packet = struct.pack("=I", len(incoming)) + incoming
            output = io.BytesIO()
            native_host(resolver, io.BytesIO(packet), output)
            output.seek(0)
            length = struct.unpack("=I", output.read(4))[0]
            response = json.loads(output.read(length))
            self.assertEqual(response["code"], "invalid_uri")
            self.assertIn("error", response)

    def test_unicode_paths_moved_install_ownership_and_default_handler_change(self):
        # Spaces and non-ASCII characters in POSIX and Windows launcher quoting.
        posix_cmd = launcher_text("/opt/py 3/python3", "/Users/café 日本語/run.py", "/Users/café 日本語/state dir", "open")
        self.assertIn("café 日本語", posix_cmd)
        win_cmd = launcher_text("C:\\Program Files\\Python\\python.exe", "C:\\Users\\café 日本語\\run.py", "C:\\Users\\café 日本語\\state", "open", True)
        self.assertIn("café 日本語", win_cmd)

        # Simulate Linux install, moved-install detection, existing ownership refusal, and uninstall after default-handler change.
        with tempfile.TemporaryDirectory() as directory:
            fake_home = Path(directory) / "home café"
            state = fake_home / "state 日本語"
            resolver = Resolver(state)
            cached = b"verified cached content" * 6
            cid = compute_cid(cached)
            resolver.store(cid, cached, resolver.config["cache_bytes"])

            xdg_state = {"default": "previous-app.desktop", "set_calls": []}
            def fake_xdg(command, *args, **kwargs):
                if command[:3] == ["xdg-mime", "query", "default"]:
                    return subprocess.CompletedProcess(command, 0, stdout=xdg_state["default"] + "\n", stderr="")
                if command[:2] == ["xdg-mime", "default"]:
                    xdg_state["default"] = command[2]
                    xdg_state["set_calls"].append(command[2])
                    return subprocess.CompletedProcess(command, 0, stdout="", stderr="")
                raise AssertionError(f"Unexpected command: {command}")

            desktop_file = fake_home / ".local/share/applications/org.t256.helper.desktop"
            with patch("t256_helper.install.current_platform", return_value="linux"), \
                 patch("t256_helper.install.Path.home", return_value=fake_home), \
                 patch("t256_helper.install.subprocess.run", side_effect=fake_xdg):
                # Existing handler owned by another install refuses unless replace=True.
                desktop_file.parent.mkdir(parents=True, exist_ok=True)
                desktop_file.write_text("[Desktop Entry]\nName=Other\n", encoding="utf-8")
                with self.assertRaises(ValueError):
                    install(resolver)
                # Explicit replace succeeds and records status.
                install(resolver, replace=True)
                status = registration_status(resolver)
                self.assertTrue(status["installed"])
                self.assertFalse(status["moved"])
                self.assertEqual(xdg_state["default"], "org.t256.helper.desktop")
                self.assertIn("café", desktop_file.read_text(encoding="utf-8"))
                # Moving ENTRY is detected by registration_status and fixed by re-running install().
                with patch("t256_helper.install.ENTRY", Path("/moved/location/run.py")):
                    self.assertTrue(registration_status(resolver)["moved"])
                install(resolver)
                self.assertFalse(registration_status(resolver)["moved"])
                # User changes default handler elsewhere before uninstalling: uninstall MUST NOT overwrite it.
                xdg_state["default"] = "user-new-handler.desktop"
                uninstall(resolver)
                self.assertEqual(xdg_state["default"], "user-new-handler.desktop")
                self.assertFalse(desktop_file.exists())
                self.assertFalse(registration_status(resolver)["installed"])
                # Settings and verified cache survive uninstall.
                self.assertTrue((state / "config.json").exists())
                self.assertEqual((state / "cache" / cid).read_bytes(), cached)

    def test_standalone_packages_build_and_run_from_unicode_path(self):
        import tarfile, zipfile
        from build_packages import build as build_packages
        with tempfile.TemporaryDirectory() as directory:
            out = Path(directory) / "packages"
            created = build_packages(out)
            names = sorted(p.name for p in created)
            self.assertEqual(names, ["t256-helper-linux.tar.gz", "t256-helper-macos.zip", "t256-helper-windows.zip"])
            with zipfile.ZipFile(out / "t256-helper-windows.zip") as zf:
                self.assertIn("t256-helper-windows/t256.cmd", zf.namelist())
                self.assertIn("t256-helper-windows/install.cmd", zf.namelist())
                self.assertIn("t256-helper-windows/uninstall.cmd", zf.namelist())
            with tarfile.open(out / "t256-helper-linux.tar.gz", "r:gz") as tf:
                self.assertIn("t256-helper-linux/t256", tf.getnames())
            if sys.platform != "win32":
                extract_dir = Path(directory) / "extract café 日本語"
                with zipfile.ZipFile(out / "t256-helper-macos.zip") as zf:
                    zf.extractall(extract_dir)
                runner = extract_dir / "t256-helper-macos/t256"
                runner.chmod(0o755)
                env = dict(os.environ, T256_PYTHON=sys.executable)
                result = subprocess.run([str(runner), "--state", str(extract_dir / "state"), "status"], capture_output=True, encoding="utf-8", env=env, check=True)
                self.assertEqual(json.loads(result.stdout)["installed"], False)

    @unittest.skipUnless(sys.platform == "darwin", "Native macOS Swift app build requires macOS")
    def test_native_macos_swift_app_builds_signs_and_passes_smoke_test(self):
        import plistlib
        script = Path(__file__).resolve().parents[1] / "build_macos_app.sh"
        with tempfile.TemporaryDirectory() as directory:
            out = Path(directory) / "macos out café"
            result = subprocess.run(["sh", str(script), "--output", str(out), "--no-dmg"], capture_output=True, encoding="utf-8", check=True)
            self.assertIn("OK ", result.stdout)
            info = out / "t256 Helper.app/Contents/Info.plist"
            with info.open("rb") as stream:
                props = plistlib.load(stream)
            self.assertEqual(props["CFBundleIdentifier"], "org.t256.helper")
            self.assertEqual(props["CFBundleURLTypes"][0]["CFBundleURLSchemes"], ["t256"])

    def test_windows_inno_setup_staging_is_per_user_and_ownership_aware(self):
        from build_windows_installer import build as build_windows
        with tempfile.TemporaryDirectory() as directory:
            out = Path(directory) / "win out café"
            iss_path = build_windows(out, version="0.2.0", stage_only=True)
            text = iss_path.read_text(encoding="utf-8")
            self.assertIn("PrivilegesRequired=lowest", text)
            self.assertIn("HasForeignHandler", text)
            self.assertIn("replacescheme", text)
            self.assertIn("run.py\"\" install", text)
            self.assertIn("run.py\"\" uninstall", text)
            self.assertIn("0.2.0", text)
            self.assertTrue((out / "stage/t256.cmd").exists())
            self.assertTrue((out / "stage/app/browser-support/run.py").exists())
            signed_iss = build_windows(out / "signed", version="0.2.0", sign_command="signtool sign $f", stage_only=True)
            self.assertIn("SignTool=t256sign", signed_iss.read_text(encoding="utf-8"))

    def test_runtime_manifest_and_checksum_verified_extraction(self):
        import hashlib, io, tarfile
        from fetch_runtime import fetch_runtime, load_manifest, safe_extract_tar
        manifest = load_manifest()
        self.assertEqual(set(manifest["targets"]), {"macos-arm64", "macos-x64", "linux-x64", "linux-arm64", "windows-x64"})
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            # Build a clean fake runtime tar.gz and a matching temporary manifest.
            good_tar = root / "runtime.tar.gz"
            with tarfile.open(good_tar, "w:gz") as tf:
                info = tarfile.TarInfo("python/bin/python3")
                payload = b"#!/bin/sh\necho fake-python\n"
                info.size = len(payload); info.mode = 0o755
                tf.addfile(info, io.BytesIO(payload))
            digest = hashlib.sha256(good_tar.read_bytes()).hexdigest()
            test_manifest = root / "runtimes.json"
            test_manifest.write_text(json.dumps({
                "targets": {"linux-x64": {"platform": "linux", "filename": "runtime.tar.gz", "url": "https://example.org/runtime.tar.gz", "sha256": digest}}
            }), encoding="utf-8")
            extracted = fetch_runtime("linux-x64", root / "out", manifest_path=test_manifest, local_archive=good_tar)
            self.assertTrue((extracted / "bin/python3").is_file())
            # Mismatched SHA-256 is rejected before extraction.
            bad_manifest = root / "bad.json"
            bad_manifest.write_text(json.dumps({
                "targets": {"linux-x64": {"platform": "linux", "filename": "runtime.tar.gz", "url": "https://example.org/runtime.tar.gz", "sha256": "0" * 64}}
            }), encoding="utf-8")
            with self.assertRaises(ValueError):
                fetch_runtime("linux-x64", root / "out-bad", manifest_path=bad_manifest, local_archive=good_tar)
            # Path traversal inside archive is rejected.
            evil_tar = root / "evil.tar.gz"
            with tarfile.open(evil_tar, "w:gz") as tf:
                info = tarfile.TarInfo("../escape.txt"); info.size = 3
                tf.addfile(info, io.BytesIO(b"bad"))
            with self.assertRaises(ValueError):
                safe_extract_tar(evil_tar, root / "evil-out")


if __name__ == "__main__": unittest.main()
