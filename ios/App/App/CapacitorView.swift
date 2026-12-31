import SwiftUI
import Capacitor

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        let controller = CAPBridgeViewController()
        IncomingDocumentBridge.activeController = controller
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
            let queued = IncomingDocumentBridge.pendingBatches
            IncomingDocumentBridge.pendingBatches.removeAll()
            for batch in queued {
                if let data = try? JSONSerialization.data(withJSONObject: batch),
                   let json = String(data: data, encoding: .utf8) {
                    controller.webView?.evaluateJavaScript("window.__dvReceiveIncomingBatch && window.__dvReceiveIncomingBatch(\(json));")
                }
            }
        }
        return controller
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {
        IncomingDocumentBridge.activeController = vc
    }
}
