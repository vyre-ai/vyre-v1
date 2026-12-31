import SwiftUI

/// The four pages by name, and the plus that starts something from any of them.
struct MainBar: View {
    @Environment(Here.self) private var here
    let at: CGFloat

    var body: some View {
        HStack(spacing: 10) {
            tabs
            Button { here.new(NewStart(home: here.tab == .home)) } label: {
                Image(systemName: "plus").font(.system(size: 24, weight: .medium))
                    .foregroundStyle(Theme.actInk)
                    .frame(width: 62, height: 62)
                    .background(Theme.act, in: Circle())
                    .shadow(color: .black.opacity(0.14), radius: 12, y: 6)
            }
            .buttonStyle(Shrink())
            .accessibilityLabel("New")
        }
        .padding(.horizontal, 14).padding(.bottom, 4)
        .background(alignment: .bottom) {
            LinearGradient(
                stops: [.init(color: Theme.floor.opacity(0), location: 0), .init(color: Theme.floor.opacity(0.85), location: 0.5), .init(color: Theme.floor, location: 1)],
                startPoint: .top, endPoint: .bottom
            )
            .frame(height: 150).offset(y: 34).allowsHitTesting(false)
        }
        // the bar keeps its size as the system's own does; a long press shows it large
        .dynamicTypeSize(...DynamicTypeSize.large)
    }

    private var tabs: some View {
        HStack(spacing: 0) {
            ForEach(Tab.allCases) { tab in
                let on = here.tab == tab
                Button { withAnimation(.snappy(duration: 0.35)) { here.tab = tab } } label: {
                    VStack(spacing: 3) {
                        Image(systemName: tab.symbol).font(.system(size: 19, weight: .medium)).frame(height: 24)
                        Text(tab.name).font(.system(size: 11, weight: .semibold))
                    }
                    .foregroundStyle(on ? Theme.ink : Theme.ink3)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel(tab.name)
                .accessibilityAddTraits(on ? [.isSelected, .isButton] : .isButton)
                .accessibilityShowsLargeContentViewer { Label(tab.name, systemImage: tab.symbol) }
            }
        }
        .padding(4)
        .background {
            GeometryReader { box in
                let wide = (box.size.width - 8) / 4
                Capsule().fill(Theme.soft)
                    .frame(width: wide, height: box.size.height - 8)
                    .offset(x: 4 + wide * min(3, max(0, at)), y: 4)
            }
        }
        .frame(height: 62)
        .glass(Capsule())
        .accessibilityElement(children: .contain)
        .accessibilityLabel("Pages")
    }
}

/// Gives a little under the finger.
struct Shrink: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.scaleEffect(configuration.isPressed ? 0.93 : 1).animation(.snappy(duration: 0.15), value: configuration.isPressed)
    }
}
