import SwiftUI

/// Keeps a chat at its last words: when the keyboard opens, a message goes out, or an answer grows.
/// Somebody who has scrolled up stays where they are, until they send something themselves.
struct FollowTheEnd: ViewModifier {
    /// Changes when the person sends.
    let sent: String?
    /// Changes when the chat goes to an older message.
    var away: String?
    @State private var place = ScrollPosition(edge: .bottom)
    @State private var atEnd = true

    private struct Room: Equatable {
        let content: CGFloat
        let covered: CGFloat
        let height: CGFloat
    }

    func body(content: Content) -> some View {
        content
            .scrollPosition($place)
            .defaultScrollAnchor(.bottom)
            // only a finger decides whether the end is followed; the keyboard moving it away does not
            .onScrollPhaseChange { old, new, now in
                if new == .interacting {
                    atEnd = false
                } else if new == .idle, old != .animating {
                    let shown = now.geometry
                    atEnd = shown.contentSize.height + shown.contentInsets.bottom - shown.contentOffset.y - shown.containerSize.height < 60
                }
            }
            .onScrollGeometryChange(for: Room.self) { shown in
                Room(content: shown.contentSize.height, covered: shown.contentInsets.bottom, height: shown.containerSize.height)
            } action: { old, new in
                guard atEnd, old != new else { return }
                place.scrollTo(edge: .bottom)
            }
            .onChange(of: away) { _, new in if new != nil { atEnd = false } }
            .onChange(of: sent) { _, new in
                guard new != nil else { return }
                atEnd = true
                withAnimation(.easeOut(duration: 0.2)) { place.scrollTo(edge: .bottom) }
            }
    }
}
