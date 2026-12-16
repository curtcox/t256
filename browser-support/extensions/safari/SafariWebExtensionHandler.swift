import Foundation
import SafariServices

/// Safari Web Extension native messaging handler for the containing macOS app.
///
/// Safari does not use Chrome/Firefox Python native-host JSON manifests or an
/// omnibox API. Instead, `browser.runtime.sendNativeMessage` delivers messages
/// to this handler, which talks over loopback HTTP to the running t256 helper
/// using its runtime capability file (or returns an actionable error so the
/// popup's manual connection URL fallback remains usable).
final class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {
    private static let appGroupIdentifier = "group.org.t256.helper"

    func beginRequest(with context: NSExtensionContext) {
        let item = context.inputItems.first as? NSExtensionItem
        let rawMessage = item?.userInfo?[SFExtensionMessageKey]
        let replyPayload: [String: Any]
        if let message = rawMessage as? [String: Any] {
            replyPayload = handle(message: message)
        } else {
            replyPayload = ["error": "Native request must be an object", "code": "helper_error"]
        }
        let response = NSExtensionItem()
        response.userInfo = [SFExtensionMessageKey: replyPayload]
        context.completeRequest(returningItems: [response], completionHandler: nil)
    }

    private func handle(message: [String: Any]) -> [String: Any] {
        guard let action = message["action"] as? String else {
            return ["error": "Unsupported native action", "code": "helper_error"]
        }
        guard ["open", "settings", "connection"].contains(action) else {
            return ["error": "Unsupported native action", "code": "helper_error"]
        }
        guard let runtime = loadRuntime() else {
            return [
                "error": "Start the t256 desktop helper or paste a website connection URL from helper settings",
                "code": "helper_unavailable",
            ]
        }
        if action == "settings" {
            let check = loopbackRequest(runtime: runtime, path: "/api/config", method: "GET", body: nil)
            if let error = check.error { return error }
            return ["url": runtime.settingsURL, "destination": "extension"]
        }
        if action == "open" {
            guard let uri = message["uri"] as? String, !uri.isEmpty else {
                return ["error": "Expected a t256 URI", "code": "invalid_uri"]
            }
            let result = loopbackRequest(runtime: runtime, path: "/api/open", method: "POST", body: ["uri": uri])
            if let error = result.error { return error }
            guard let url = result.json?["url"] as? String, isLoopbackURL(url) else {
                return ["error": "Invalid helper address", "code": "helper_error"]
            }
            return ["url": url, "destination": "extension"]
        }
        // action == "connection"
        guard let origin = message["origin"] as? String, !origin.isEmpty else {
            return ["error": "Grant this website access in the helper settings first", "code": "origin_not_granted"]
        }
        let result = loopbackRequest(runtime: runtime, path: "/api/grant", method: "POST", body: ["origin": origin])
        if let error = result.error { return error }
        guard let base = result.json?["base"] as? String, isLoopbackURL(base) else {
            return ["error": "Invalid helper address", "code": "helper_error"]
        }
        return ["base": base]
    }

    private struct RuntimeConfig {
        let origin: String
        let admin: String
        let settingsURL: String
    }

    private func candidateStateDirectories() -> [URL] {
        var directories: [URL] = []
        if let groupDir = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: Self.appGroupIdentifier) {
            directories.append(groupDir.appendingPathComponent("t256", isDirectory: true))
        }
        if let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first {
            directories.append(appSupport.appendingPathComponent("t256", isDirectory: true))
        }
        return directories
    }

    private func loadRuntime() -> RuntimeConfig? {
        for directory in candidateStateDirectories() {
            let fileURL = directory.appendingPathComponent("runtime.json")
            guard let data = try? Data(contentsOf: fileURL),
                  let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let origin = object["origin"] as? String,
                  let admin = object["admin"] as? String,
                  let settingsURL = object["settings_url"] as? String,
                  isLoopbackOrigin(origin),
                  isLoopbackURL(settingsURL) else {
                continue
            }
            return RuntimeConfig(origin: origin, admin: admin, settingsURL: settingsURL)
        }
        return nil
    }

    private func isLoopbackOrigin(_ value: String) -> Bool {
        guard let components = URLComponents(string: value),
              components.scheme == "http",
              components.host == "127.0.0.1",
              components.user == nil,
              components.password == nil,
              components.path.isEmpty,
              components.query == nil,
              components.fragment == nil else {
            return false
        }
        return true
    }

    private func isLoopbackURL(_ value: String) -> Bool {
        guard let components = URLComponents(string: value),
              components.scheme == "http",
              components.host == "127.0.0.1",
              components.user == nil,
              components.password == nil else {
            return false
        }
        return true
    }

    private func loopbackRequest(runtime: RuntimeConfig, path: String, method: String, body: [String: Any]?) -> (json: [String: Any]?, error: [String: Any]?) {
        guard let url = URL(string: runtime.origin + path) else {
            return (nil, ["error": "Invalid helper runtime address", "code": "helper_error"])
        }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 5.0)
        request.httpMethod = method
        request.setValue("Bearer " + runtime.admin, forHTTPHeaderField: "Authorization")
        if let body = body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        }
        let semaphore = DispatchSemaphore(value: 0)
        var statusCode = 0
        var responseData: Data?
        var requestError: Error?
        let task = URLSession(configuration: .ephemeral).dataTask(with: request) { data, response, error in
            statusCode = (response as? HTTPURLResponse)?.statusCode ?? 0
            responseData = data
            requestError = error
            semaphore.signal()
        }
        task.resume()
        if semaphore.wait(timeout: .now() + 6.0) == .timedOut {
            task.cancel()
            return (nil, ["error": "Helper did not respond in time", "code": "helper_unavailable"])
        }
        if requestError != nil || statusCode == 0 {
            return (nil, ["error": "Start the t256 desktop helper or paste a website connection URL from helper settings", "code": "helper_unavailable"])
        }
        let parsed = responseData.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
        if statusCode == 403 {
            return (nil, ["error": "Helper connection expired; restart or reopen from helper settings", "code": "expired_connection"])
        }
        if statusCode == 400 {
            let message = parsed?["error"] as? String ?? "Invalid request"
            let code = message.contains("granted") ? "origin_not_granted" : "invalid_uri"
            return (nil, ["error": message, "code": code])
        }
        if statusCode < 200 || statusCode >= 300 {
            return (nil, ["error": parsed?["error"] as? String ?? "Provider operation failed", "code": "helper_error"])
        }
        return (parsed, nil)
    }
}
