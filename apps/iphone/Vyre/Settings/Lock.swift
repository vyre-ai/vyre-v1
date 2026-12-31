import LocalAuthentication
import Observation
import SwiftUI

/// "Open with Face ID": the curtain stays closed until the phone knows its owner.
@MainActor @Observable
final class Lock {
    static let one = Lock()
    private static let key = "open with face"
    private(set) var on = UserDefaults.standard.bool(forKey: key)
    /// The app was away and nobody has shown themselves since.
    private(set) var shut = false
    private var asking = false

    /// "Face ID", "Touch ID", or the code on a phone without either.
    static var name: String {
        let context = LAContext()
        _ = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
        switch context.biometryType {
        case .faceID: return "Face ID"
        case .touchID: return "Touch ID"
        default: return "your code"
        }
    }

    /// Asked once more before it is turned on or off. Gives words back when it can not be.
    func set(_ next: Bool) async -> String? {
        let context = LAContext()
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) else { return "Set a code on this iPhone first." }
        guard await ask(next ? "Open \(AppInfo.name) with it from now on." : "Open \(AppInfo.name) without it.") else { return nil }
        on = next
        UserDefaults.standard.set(next, forKey: Self.key)
        return nil
    }

    func away() { if on, !asking { shut = true } }

    /// True when the app may be shown.
    func open() async -> Bool {
        guard on, shut else { return true }
        guard !asking else { return false }
        if await ask("Open \(AppInfo.name).") { shut = false }
        return !shut
    }

    private func ask(_ why: String) async -> Bool {
        asking = true
        defer { asking = false }
        return (try? await LAContext().evaluatePolicy(.deviceOwnerAuthentication, localizedReason: why)) ?? false
    }
}
