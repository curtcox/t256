import AppKit
import Foundation

/// Native macOS URL-scheme handler for `t256:<CID>[.suffix]`.
///
/// Receives `t256:` URLs from LaunchServices without interpreting the opaque CID
/// as a host, delegates to the bundled helper (`Contents/Resources/app/browser-support/run.py`)
/// using the bundled Python runtime when present, and opens settings when launched directly.
final class AppDelegate: NSObject, NSApplicationDelegate {
    private var handledURL = false

    func application(_ application: NSApplication, open urls: [URL]) {
        handledURL = true
        for url in urls {
            dispatch(urlString: url.absoluteString)
        }
        DispatchQueue.main.async {
            NSApp.terminate(nil)
        }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        // Give LaunchServices a brief moment to deliver an initial open-URL Apple Event.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
            if !self.handledURL {
                self.runHelper(arguments: ["settings"])
                NSApp.terminate(nil)
            }
        }
    }

    private func dispatch(urlString: String) {
        guard Self.isValidT256Scheme(urlString) else {
            presentAlert(title: "Invalid t256 URI", message: "Expected a t256:<CID>[.suffix] URI.")
            return
        }
        runHelper(arguments: ["open", urlString])
    }

    private func runHelper(arguments: [String]) {
        guard let paths = Self.resolveBundledPaths(bundle: Bundle.main) else {
            presentAlert(title: "t256 Helper Incomplete", message: "Bundled helper files could not be located inside the application bundle.")
            return
        }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: paths.python)
        process.arguments = [paths.entry] + arguments
        let stderrPipe = Pipe()
        process.standardError = stderrPipe
        process.standardOutput = FileHandle.nullDevice
        do {
            try process.run()
            process.waitUntilExit()
            if process.terminationStatus != 0 {
                let data = stderrPipe.fileHandleForReading.readDataToEndOfFile()
                let raw = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
                let message = raw.isEmpty ? "The t256 helper could not open this content." : raw
                presentAlert(title: "t256 Helper", message: message)
            }
        } catch {
            presentAlert(title: "t256 Helper", message: "Could not launch the bundled t256 helper runtime.")
        }
    }

    private func presentAlert(title: String, message: String) {
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = title
        alert.informativeText = message
        alert.addButton(withTitle: "OK")
        alert.runModal()
    }

    static func isValidT256Scheme(_ value: String) -> Bool {
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.lowercased().hasPrefix("t256:") else { return false }
        let body = trimmed.dropFirst(5)
        return !body.isEmpty && !body.hasPrefix("//") && !body.contains("#") && !body.contains("?")
    }

    static func resolveBundledPaths(bundle: Bundle) -> (python: String, entry: String)? {
        guard let resources = bundle.resourceURL else { return nil }
        let entryURL = resources.appendingPathComponent("app/browser-support/run.py")
        guard FileManager.default.fileExists(atPath: entryURL.path) else { return nil }
        let candidates = [
            resources.appendingPathComponent("runtime/bin/python3").path,
            resources.appendingPathComponent("runtime/python3").path,
            ProcessInfo.processInfo.environment["T256_PYTHON"] ?? "",
            "/opt/homebrew/bin/python3",
            "/usr/local/bin/python3",
            "/usr/bin/python3",
        ]
        for candidate in candidates where !candidate.isEmpty && FileManager.default.isExecutableFile(atPath: candidate) {
            return (candidate, entryURL.path)
        }
        return nil
    }
}

if CommandLine.arguments.contains("--smoke-test") {
    guard let paths = AppDelegate.resolveBundledPaths(bundle: Bundle.main) else {
        fputs("smoke-test failed: bundled helper entry not found\n", stderr)
        exit(1)
    }
    guard AppDelegate.isValidT256Scheme("t256:AAAAAAAFaGVsbG8.txt"),
          !AppDelegate.isValidT256Scheme("t256://bad"),
          !AppDelegate.isValidT256Scheme("https://example.org") else {
        fputs("smoke-test failed: URI scheme validation mismatch\n", stderr)
        exit(1)
    }
    print("OK \(paths.entry)")
    exit(0)
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
