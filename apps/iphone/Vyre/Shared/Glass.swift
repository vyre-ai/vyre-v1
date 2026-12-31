import SwiftUI

extension View {
    /// The system's glass where it has it, and a plain blurred look before that.
    @ViewBuilder func glass(_ shape: some Shape, press: Bool = false) -> some View {
        if #available(iOS 26, *) {
            glassEffect(press ? .regular.interactive() : .regular, in: shape)
        } else {
            background(.regularMaterial, in: shape).shadow(color: .black.opacity(0.1), radius: 12, y: 6)
        }
    }

    /// A card on the floor.
    func card(_ corner: CGFloat = 24) -> some View {
        background {
            RoundedRectangle(cornerRadius: corner).fill(Theme.card).shadow(color: .black.opacity(0.07), radius: 14, y: 6)
        }
    }
}

/// A round button of glass with one sign in it.
struct RoundButton: View {
    let name: String
    let symbol: String
    let press: () -> Void

    var body: some View {
        Button(action: press) {
            Image(systemName: symbol).font(.system(size: 17, weight: .semibold))
                .frame(width: 44, height: 44).contentShape(Circle())
        }
        .buttonStyle(.plain)
        .foregroundStyle(Theme.ink)
        .glass(Circle(), press: true)
        .accessibilityLabel(name)
    }
}

/// The wide black button, and the quiet one beside it.
struct Wide: ButtonStyle {
    var go = true

    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(.body.weight(.semibold))
            .lineLimit(1).minimumScaleFactor(0.7)
            .padding(.horizontal, 12)
            .frame(maxWidth: .infinity).frame(minHeight: 50)
            .foregroundStyle(go ? Theme.actInk : Theme.ink)
            .background(go ? Theme.act : Theme.soft, in: Capsule())
            .contentShape(Capsule())
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}

/// Words that can be pressed, with the whole height of a finger around them.
struct Quiet: ButtonStyle {
    var wide = false
    var alignment = Alignment.center

    func makeBody(configuration: Configuration) -> some View {
        configuration.label.foregroundStyle(Theme.ink2)
            .frame(maxWidth: wide ? .infinity : nil, minHeight: 44, alignment: alignment)
            .contentShape(Rectangle())
            .opacity(configuration.isPressed ? 0.5 : 1)
    }
}

/// A row that goes soft under the finger.
struct RowPress: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .contentShape(Rectangle())
            .background(configuration.isPressed ? Theme.soft.opacity(0.7) : .clear)
    }
}
