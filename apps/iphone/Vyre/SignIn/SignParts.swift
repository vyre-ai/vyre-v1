import SwiftUI
import UIKit
import VyreKit

/// One field as the design draws it: a small label inside a card, the words under it.
struct Labelled<Field: View>: View {
    let label: String
    @ViewBuilder let field: Field

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(label).font(.footnote).foregroundStyle(Theme.ink3).accessibilityHidden(true)
            field.font(.body).frame(minHeight: 26).accessibilityLabel(label)
        }
        .padding(.horizontal, 16).padding(.vertical, 8)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: 14))
        .shadow(color: .black.opacity(0.05), radius: 10, y: 6)
    }
}

/// The dark button, and the quiet one.
struct WideButton: ButtonStyle {
    var quiet = false
    @Environment(\.isEnabled) private var enabled

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.semibold)).multilineTextAlignment(.center)
            .frame(maxWidth: .infinity, minHeight: 52)
            .foregroundStyle(quiet ? Theme.ink : Theme.actInk)
            .background(quiet ? Theme.soft : Theme.act, in: Capsule())
            .opacity(configuration.isPressed || !enabled ? 0.6 : 1)
    }
}

/// Words alone, as wide as the dark button above them.
struct PlainWide: ButtonStyle {
    var colour = Theme.ink2

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.semibold)).multilineTextAlignment(.center).foregroundStyle(colour)
            .frame(maxWidth: .infinity, minHeight: 44).contentShape(Rectangle())
            .opacity(configuration.isPressed ? 0.6 : 1)
    }
}

/// What stands at the bottom of a page.
struct Foot<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View { VStack(spacing: 4) { content }.padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 8) }
}

struct ProblemLine: View {
    let words: String?

    var body: some View {
        if let words {
            Label(words, systemImage: "exclamationmark.circle").font(.subheadline).foregroundStyle(Theme.amber)
                .frame(maxWidth: .infinity, alignment: .leading)
                .onAppear { AccessibilityNotification.Announcement(words).post() }
        }
    }
}

/// The company's own picture, or the first letter of its name.
struct TeamMark: View {
    let team: Team
    let size: CGFloat

    var body: some View {
        Group {
            if let picture = team.picture.flatMap(UIImage.init(data:)) {
                Image(uiImage: picture).resizable().scaledToFill()
            } else {
                Text(verbatim: String(team.name.prefix(1)).uppercased()).font(.system(size: size * 0.46, weight: .bold))
                    .foregroundStyle(Theme.actInk).frame(width: size, height: size).background(Theme.act)
            }
        }
        .frame(width: size, height: size)
        .clipShape(RoundedRectangle(cornerRadius: size * 0.28))
        .accessibilityHidden(true)
    }
}

/// A page to type on. The button under the fields stays above the keyboard.
struct TypingPage<Content: View>: View {
    let problem: String?
    @ViewBuilder let content: Content

    var body: some View {
        ScrollViewReader { scroll in
            ScrollView {
                VStack(spacing: 10) { content }.padding(.horizontal, 20).padding(.top, 16).padding(.bottom, 16)
            }
            .scrollBounceBehavior(.basedOnSize)
            .scrollDismissesKeyboard(.interactively)
            .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardDidShowNotification)) { _ in
                withAnimation { scroll.scrollTo("go", anchor: .bottom) }
            }
            .task(id: problem) {
                // the words push the button down, after they are laid out
                guard problem != nil, (try? await Task.sleep(for: .milliseconds(100))) != nil else { return }
                withAnimation { scroll.scrollTo("go", anchor: .bottom) }
            }
        }
        .background(Theme.floor.ignoresSafeArea())
    }
}
