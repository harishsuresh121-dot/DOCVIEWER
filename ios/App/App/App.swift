import SwiftUI
import Capacitor
import Foundation

/// Stages incoming security-scoped file URLs from iOS Files / Mail / Share Sheet
/// into app-private temporary storage so the web layer can open them safely offline.
enum IncomingDocumentBridge {
    static let incomingFolder = "incoming"
    static var pendingBatches: [[String: Any]] = []
    static weak var activeController: CAPBridgeViewController?

    static func handle(url: URL) {
        guard url.isFileURL else {
            SceneDelegateProxy.shared.handle(openURL: url)
            return
        }

        let accessed = url.startAccessingSecurityScopedResource()
        defer {
            if accessed { url.stopAccessingSecurityScopedResource() }
        }

        let fm = FileManager.default
        let dir = fm.temporaryDirectory.appendingPathComponent(incomingFolder, isDirectory: true)
        try? fm.createDirectory(at: dir, withIntermediateDirectories: true)

        let rawName = url.lastPathComponent.isEmpty ? "document" : url.lastPathComponent
        let cacheName = "\(UUID().uuidString)_\(rawName)"
        let dest = dir.appendingPathComponent(cacheName)

        var item: [String: Any] = ["uri": url.absoluteString, "name": rawName]
        do {
            if fm.fileExists(atPath: dest.path) {
                try fm.removeItem(at: dest)
            }
            try fm.copyItem(at: url, to: dest)
            let attrs = try fm.attributesOfItem(atPath: dest.path)
            let size = (attrs[.size] as? NSNumber)?.int64Value ?? 0
            if size == 0 {
                try? fm.removeItem(at: dest)
                item["error"] = "This document is empty (0 bytes)."
                item["errorCode"] = "EMPTY_FILE"
            } else {
                let handle = try FileHandle(forReadingFrom: dest)
                let head = try handle.read(upToCount: 16) ?? Data()
                try? handle.close()
                item["size"] = size
                item["cacheName"] = cacheName
                item["signatureHex"] = head.map { String(format: "%02x", $0) }.joined()
                item["localUrl"] = "capacitor://localhost/_capacitor_file_\(dest.path)"
                item["ok"] = true
            }
        } catch {
            item["error"] = "Unable to access this document. Please select the file again."
            item["errorCode"] = "IO_ERROR"
        }

        let batch: [String: Any] = [
            "action": "ios.openURL",
            "fingerprint": "ios|\(url.absoluteString)|\(Date().timeIntervalSince1970)",
            "timestamp": Int64(Date().timeIntervalSince1970 * 1000),
            "items": [item],
        ]

        DispatchQueue.main.async {
            if let webView = activeController?.webView,
               let data = try? JSONSerialization.data(withJSONObject: batch),
               let json = String(data: data, encoding: .utf8) {
                webView.evaluateJavaScript("window.__dvReceiveIncomingBatch && window.__dvReceiveIncomingBatch(\(json));")
            } else {
                pendingBatches.append(batch)
            }
        }
    }
}

@main
struct CapacitorApp: App {
    @UIApplicationDelegateAdaptor(AppDelegate.self) var appDelegate

    var body: some Scene {
        WindowGroup {
            CapacitorView()
                .ignoresSafeArea()
                .onOpenURL { url in
                    IncomingDocumentBridge.handle(url: url)
                }
                .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) { activity in
                    SceneDelegateProxy.shared.handle(userActivity: activity)
                }
        }
    }
}
