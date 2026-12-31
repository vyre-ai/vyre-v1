import SwiftUI
import VyreKit

struct WayInView: View {
    @Environment(AppModel.self) private var model
    @Bindable var way: WayIn

    var body: some View {
        NavigationStack(path: $way.path) {
            Welcome(way: way)
                .toolbar {
                    // somebody who adds a Space can go back to the one that was open
                    if model.before != nil {
                        ToolbarItem(placement: .topBarLeading) {
                            Button("Back", systemImage: "chevron.left") { Task { await model.backToSpace() } }.labelStyle(.iconOnly)
                        }
                    }
                }
                .navigationDestination(for: WayIn.Step.self) { step in
                    page(step).navigationBarTitleDisplayMode(.inline).toolbarBackground(.hidden, for: .navigationBar)
                }
        }
        .foregroundStyle(Theme.ink)
        .onChange(of: way.path) { old, new in if new.count < old.count, new.last != .address { way.problem = nil } }
    }

    @ViewBuilder private func page(_ step: WayIn.Step) -> some View {
        switch step {
        case .scan: ScanPage(way: way)
        case .team(let team): IsThisYourTeam(way: way, team: team)
        case .number(let number): TypeTheNumber(way: way, number: number)
        case .address: AddressPage(way: way)
        case .company(let team): CompanyPage(way: way, team: team)
        case .code(let challenge): SecondStep(way: way, challenge: challenge)
        }
    }
}

/// The first thing anybody sees. The faces are Vyre's own: no company's agents are shown to a stranger.
private struct Welcome: View {
    let way: WayIn
    @Environment(\.dynamicTypeSize) private var letters

    var body: some View {
        GeometryReader { room in
            ScrollView {
                VStack(spacing: 12) {
                    Crowd().scaleEffect(letters.isAccessibilitySize ? 0.55 : 1).frame(height: letters.isAccessibilitySize ? 170 : 310)
                    Text("Your team is waiting for you").font(.largeTitle.bold()).frame(maxWidth: letters.isAccessibilitySize ? nil : 290)
                        .accessibilityAddTraits(.isHeader).accessibilityIdentifier("sign.title").padding(.top, 20)
                    Text("On your computer, open Vyre and choose \(Text("Add your iPhone").bold().foregroundStyle(Theme.ink)).")
                        .foregroundStyle(Theme.ink2).frame(maxWidth: letters.isAccessibilitySize ? nil : 310)
                }
                .multilineTextAlignment(.center)
                .padding(.horizontal, 24).padding(.vertical, 16)
                .frame(maxWidth: .infinity, minHeight: room.size.height)
            }
            .scrollBounceBehavior(.basedOnSize)
        }
        .safeAreaInset(edge: .bottom) {
            Foot {
                Button("Scan the code") { way.scan() }.buttonStyle(WideButton())
                Button("Type it instead") { way.byHand() }.buttonStyle(PlainWide())
            }
        }
        .background(Theme.floor.ignoresSafeArea())
    }
}

private struct Crowd: View {
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var here = false
    private let faces: [(String, CGFloat, CGFloat, CGFloat, FaceState)] = [
        ("assistant", 112, 141, 96, .awake), ("f.square.coral.antenna", 84, 38, 56, .idle), ("f.drop.mint.sprout", 78, 276, 40, .idle),
        ("h1", 64, 58, 190, .idle), ("f.dome.honey.glasses", 72, 268, 172, .idle), ("h2", 52, 176, 6, .idle), ("h3", 58, 170, 236, .idle),
    ]

    var body: some View {
        ZStack(alignment: .topLeading) {
            ForEach(Array(faces.enumerated()), id: \.offset) { at, face in
                FaceView(id: face.0, size: face.1, state: face.4)
                    .scaleEffect(here || still ? 1 : 0.6).opacity(here || still ? 1 : 0)
                    .animation(.spring(duration: 0.6, bounce: 0.35).delay(Double(at) * 0.07), value: here)
                    .offset(x: face.2, y: face.3)
            }
        }
        .frame(width: 393, height: 310, alignment: .topLeading)
        // as wide as the drawing, and never pushing the page wider
        .frame(minWidth: 0, maxWidth: .infinity)
        .accessibilityHidden(true)
        .onAppear { here = true }
    }
}
