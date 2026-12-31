import SwiftUI
import VyreKit

/// Said over a page when there has been no line to the server for a while, or when the server is newer than this app. It takes no place of its own, so nothing moves when it comes or goes.
struct LineNote: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here

    var body: some View {
        ZStack {
            if let words {
                Text(words).font(.footnote.weight(.medium)).foregroundStyle(Theme.ink2)
                    .lineLimit(2).multilineTextAlignment(.center)
                    .padding(.horizontal, 14).padding(.vertical, 7)
                    .glass(Capsule())
                    .padding(.horizontal, 20)
                    .transition(.opacity)
                    .onAppear { AccessibilityNotification.Announcement(words).post() }
            }
        }
        .animation(.easeOut(duration: 0.25), value: words)
        .allowsHitTesting(false)
    }

    private var words: String? {
        model.line == .tooOld ? "This Vyre needs a newer app" : model.trouble.map { Self.words($0, here) }
    }

    static func words(_ trouble: NoLine.Trouble, _ here: Here) -> String {
        trouble == .noNetwork ? "No connection" : "Can't reach \(here.about.json["space"]["name"].text.nonEmpty ?? "your Vyre")"
    }
}

/// For a place that is empty because nothing came: that it loads, and after a while what is wrong.
struct NotHere: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here

    var body: some View {
        Text(model.trouble.map { "\(LineNote.words($0, here)). This comes by itself." } ?? "Loading")
    }
}
