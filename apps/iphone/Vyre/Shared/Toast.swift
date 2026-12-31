import SwiftUI

/// What was just done, in a few words, and how to take it back.
struct Toast: Identifiable, Equatable {
    let id = UUID()
    let words: String
    var undo: (@MainActor () -> Void)?
    static func == (one: Toast, other: Toast) -> Bool { one.id == other.id }
}

struct ToastLine: View {
    @Binding var toast: Toast?

    var body: some View {
        ZStack {
            if let toast {
                HStack(spacing: 14) {
                    Text(verbatim: toast.words).font(.subheadline).lineLimit(3)
                    Spacer(minLength: 0)
                    if let undo = toast.undo {
                        Button("Undo") {
                            self.toast = nil
                            undo()
                        }
                        .font(.subheadline.weight(.bold)).buttonStyle(.plain).frame(minHeight: 48).contentShape(Rectangle())
                    }
                }
                .foregroundStyle(Theme.actInk)
                .padding(.horizontal, 20).frame(minHeight: 52)
                .background(Theme.act, in: RoundedRectangle(cornerRadius: 26))
                .padding(.horizontal, 14).padding(.bottom, 74)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .task(id: toast.id) {
                    AccessibilityNotification.Announcement(toast.words).post()
                    // with a way back it stays longer
                    try? await Task.sleep(for: .seconds(toast.undo == nil ? 3 : 7))
                    if !Task.isCancelled { self.toast = nil }
                }
            }
        }
        .animation(.snappy, value: toast)
    }
}
