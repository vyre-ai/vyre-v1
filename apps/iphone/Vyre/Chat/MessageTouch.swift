import SwiftUI
import UIKit
import VyreKit

/// The message the next one answers.
struct Reply: Equatable {
    let id: String
    let author: String
    let text: String
}

/// The two signs of the design. A person has one of them on a message, or none.
enum Sign {
    static let heart = "\u{2764}\u{FE0F}"
    static let nod = "\u{1F44D}"

    static func mine(_ message: Message, _ myId: String) -> String? {
        (message.reactions ?? []).first { [heart, nod].contains($0.emoji) && $0.by.contains(myId) }?.emoji
    }

    /// Puts the sign on; the same one again takes it back, the other one takes its place.
    static func give(_ sign: String, to message: Message, myId: String, session: Session) async throws {
        let had = mine(message, myId)
        if let had { try await session.react(message, had, on: false) }
        if had != sign { try await session.react(message, sign, on: true) }
    }
}

/// Slide a message to the right to reply to it. A slide from the left edge belongs to going back.
struct SlideToReply: ViewModifier {
    let reply: () -> Void
    @State private var slid: CGFloat = 0

    func body(content: Content) -> some View {
        let pull = max(0, min(slid * 0.8, 72))
        let armed = slid > 56
        content
            .offset(x: pull)
            .background(alignment: .leading) {
                if pull > 0 {
                    Image(systemName: "arrowshape.turn.up.left")
                        .font(.footnote)
                        .foregroundStyle(armed ? Theme.actInk : Theme.ink2)
                        .frame(width: 30, height: 30)
                        .background(armed ? Theme.act : Theme.soft, in: Circle())
                        .offset(x: min(pull - 40, 8))
                        .accessibilityHidden(true)
                }
            }
            .animation(.spring(duration: 0.25), value: slid == 0)
            .sensoryFeedback(.impact(weight: .light), trigger: armed) { _, now in now }
            .gesture(
                SidewaysPan(
                    moved: { slid = max(0.1, $0) },
                    ended: { far in
                        slid = 0
                        if far > 56 { reply() }
                    }))
    }
}

/// A finger that clearly goes to one side, and nothing else. SwiftUI's own drag takes every finger that lands
/// on a message, and then the page under it can not scroll.
struct SidewaysPan: UIGestureRecognizerRepresentable {
    var toLeft = false
    let moved: (CGFloat) -> Void
    let ended: (CGFloat) -> Void

    func makeCoordinator(converter: CoordinateSpaceConverter) -> Judge { Judge(toLeft: toLeft) }

    func makeUIGestureRecognizer(context: Context) -> UIPanGestureRecognizer {
        let pan = UIPanGestureRecognizer()
        pan.maximumNumberOfTouches = 1
        pan.delegate = context.coordinator
        return pan
    }

    func handleUIGestureRecognizerAction(_ pan: UIPanGestureRecognizer, context: Context) {
        let far = pan.translation(in: pan.view).x
        switch pan.state {
        case .began, .changed: moved(far)
        case .ended: ended(far)
        default: ended(0)
        }
    }

    final class Judge: NSObject, UIGestureRecognizerDelegate {
        private let toLeft: Bool
        init(toLeft: Bool) { self.toLeft = toLeft }

        func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
            guard let pan = recognizer as? UIPanGestureRecognizer else { return false }
            let speed = pan.velocity(in: pan.view)
            if toLeft { return -speed.x > 2 * abs(speed.y) }
            let start = pan.location(in: nil).x - pan.translation(in: nil).x
            return start >= 24 && speed.x > 0 && speed.x > 2 * abs(speed.y)
        }

        /// A wide table or a long line of code scrolls to its end first.
        func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldRequireFailureOf other: UIGestureRecognizer) -> Bool {
            guard toLeft, let wide = other.view as? UIScrollView, other === wide.panGestureRecognizer else { return false }
            return wide.contentSize.width > wide.bounds.width + 1
        }
    }
}

/// The sign on the corner of a message.
struct SignBadge: View {
    let sign: String?

    var body: some View {
        if let sign {
            Image(systemName: sign == Sign.heart ? "heart.fill" : "hand.thumbsup")
                .font(.footnote)
                .foregroundStyle(sign == Sign.heart ? Color.red : Theme.ink)
                .frame(width: 30, height: 30)
                .background(Theme.card, in: Circle())
                .shadow(color: .black.opacity(0.14), radius: 6, y: 3)
                .transition(.scale.combined(with: .opacity))
                .accessibilityLabel(sign == Sign.heart ? "You gave a heart" : "You nodded")
        }
    }
}

/// The heart under the newest answer. It is poured in from the bottom; a press while it pours keeps it empty.
struct HeartButton: View {
    let on: Bool
    let set: (Bool) -> Void
    @State private var pouring: Task<Void, Never>?
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        let full = on || pouring != nil
        Button {
            if let pouring {
                pouring.cancel()
                self.pouring = nil
            } else if on {
                set(false)
            } else {
                pouring = Task {
                    try? await Task.sleep(for: .seconds(still ? 0.2 : 0.8))
                    guard !Task.isCancelled else { return }
                    set(true)
                    pouring = nil
                }
            }
        } label: {
            ZStack {
                Image(systemName: "heart").foregroundStyle(full ? Color.red : Theme.ink3)
                Image(systemName: "heart.fill").foregroundStyle(Color.red)
                    .mask(alignment: .bottom) {
                        GeometryReader { box in
                            Rectangle().frame(height: full || still ? box.size.height : 0)
                                .frame(maxHeight: .infinity, alignment: .bottom)
                        }
                    }
                    .opacity(still && !full ? 0 : 1)
            }
            .font(.subheadline)
            .animation(.easeInOut(duration: full && !on ? 0.8 : 0.3), value: full)
            .frame(width: 44, height: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .sensoryFeedback(.impact(weight: .light), trigger: on) { _, now in now }
        .accessibilityLabel("Heart")
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// What the next message answers, above the box, with a way out.
struct ReplyBar: View {
    let reply: Reply
    let cancel: () -> Void

    var body: some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 1) {
                Text(reply.author).font(.footnote.weight(.semibold))
                Text(verbatim: reply.text).font(.footnote).foregroundStyle(Theme.ink3).lineLimit(1)
            }
            .padding(.leading, 10)
            .overlay(alignment: .leading) { Rectangle().fill(Theme.ink).frame(width: 2) }
            .frame(maxWidth: .infinity, alignment: .leading)
            Button(action: cancel) {
                Image(systemName: "xmark").font(.footnote).foregroundStyle(Theme.ink3)
                    .frame(width: 44, height: 44).contentShape(Rectangle())
            }
            .accessibilityLabel("Do not reply to this")
        }
        .padding(.leading, 14).padding(.vertical, 2)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 18))
    }
}
