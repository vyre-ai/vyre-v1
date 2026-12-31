@preconcurrency import AVFoundation
import SwiftUI

/// Reads codes with the camera. No picture is kept.
struct CodeCamera: View {
    let reading: Bool
    let found: @MainActor (String) -> Void
    let refused: @MainActor () -> Void
    @State private var may = false

    var body: some View {
        ZStack { if may { Sight(reading: reading, found: found) } }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .task(id: reading) {
                guard reading else { return }
                #if DEBUG
                    // a simulator has no camera
                    if let text = TestCodes.next() { return found(text) }
                #endif
                guard AVCaptureDevice.default(for: .video) != nil, await AVCaptureDevice.requestAccess(for: .video) else {
                    if !Task.isCancelled { refused() }
                    return
                }
                may = true
            }
    }
}

#if DEBUG
    /// The texts of codes a test hands in, one for each time the camera opens.
    @MainActor enum TestCodes {
        private static var left = (ProcessInfo.processInfo.environment["VYRE_TEST_CODES"] ?? "").split(separator: "\n").map(String.init)
        static func next() -> String? { left.isEmpty ? nil : left.removeFirst() }
    }
#endif

private struct Sight: UIViewRepresentable {
    let reading: Bool
    let found: @MainActor (String) -> Void

    func makeUIView(context _: Context) -> Finder { Finder() }

    func updateUIView(_ view: Finder, context _: Context) { view.found = reading ? found : nil }

    static func dismantleUIView(_ view: Finder, coordinator _: ()) { view.stop() }
}

private final class Finder: UIView, AVCaptureMetadataOutputObjectsDelegate {
    var found: (@MainActor (String) -> Void)?
    private nonisolated(unsafe) let session = AVCaptureSession()
    /// Starting and stopping the camera takes long.
    private let work = DispatchQueue(label: "vyre.camera")

    override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }

    init() {
        super.init(frame: .zero)
        guard let device = AVCaptureDevice.default(for: .video), let input = try? AVCaptureDeviceInput(device: device), session.canAddInput(input) else { return }
        session.addInput(input)
        let output = AVCaptureMetadataOutput()
        guard session.canAddOutput(output) else { return }
        session.addOutput(output)
        output.setMetadataObjectsDelegate(self, queue: .main)
        guard output.availableMetadataObjectTypes.contains(.qr) else { return }
        output.metadataObjectTypes = [.qr]
        if let shown = layer as? AVCaptureVideoPreviewLayer {
            shown.session = session
            shown.videoGravity = .resizeAspectFill
        }
        work.async { [session] in session.startRunning() }
    }

    @available(*, unavailable) required init?(coder _: NSCoder) { fatalError("not used") }

    func stop() {
        found = nil
        work.async { [session] in session.stopRunning() }
    }

    nonisolated func metadataOutput(_: AVCaptureMetadataOutput, didOutput all: [AVMetadataObject], from _: AVCaptureConnection) {
        guard let text = all.lazy.compactMap({ ($0 as? AVMetadataMachineReadableCodeObject)?.stringValue }).first else { return }
        MainActor.assumeIsolated { found?(text) }
    }
}
