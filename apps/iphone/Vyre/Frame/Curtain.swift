import SwiftUI
import UIKit

/// Covers everything that is open while the app is not in front, so the app switcher keeps no picture of it.
/// With "Open with Face ID" it stays until the phone knows its owner.
/// A window of its own: it lies over sheets, the camera and an opened file as well.
@MainActor
final class Curtain {
    static let one = Curtain()
    private var window: UIWindow?

    func close() {
        guard window == nil, let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else { return }
        let cover = UIWindow(windowScene: scene)
        cover.windowLevel = .alert + 1
        cover.rootViewController = UIHostingController(rootView: CurtainView { [weak self] in self?.open() })
        cover.isHidden = false
        window = cover
    }

    func open() {
        Task {
            guard await Lock.one.open() else { return }
            window?.isHidden = true
            window = nil
        }
    }
}

private struct CurtainView: View {
    let open: () -> Void

    var body: some View {
        Theme.floor.ignoresSafeArea().overlay(alignment: .bottom) {
            if Lock.one.shut {
                Button("Open \(AppInfo.name)", action: open).buttonStyle(Wide()).frame(width: 240).padding(.bottom, 40)
            }
        }
    }
}
