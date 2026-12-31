import Foundation

enum AppInfo {
    static let name = "Vyre AI"

    /// What a tester reads out when something is wrong: which version and which build this is.
    static func versionLine(version: String?, build: String?) -> String {
        "Version \(version ?? "?") (\(build ?? "?"))"
    }

    static var versionLine: String {
        versionLine(
            version: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String,
            build: Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String
        )
    }
}
