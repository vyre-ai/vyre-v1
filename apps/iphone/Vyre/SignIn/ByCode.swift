import SwiftUI
import VyreKit

/// The camera with the corners the code belongs in.
struct ScanPage: View {
    let way: WayIn
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        ZStack {
            Color.black
            CodeCamera(reading: way.card == nil, found: way.found) { way.byHand(cameraRefused: true) }
                .opacity(way.card == nil ? 1 : 0.5).accessibilityHidden(true)
        }
        .ignoresSafeArea()
        // over the camera, so long words never push the page out of the screen
        .overlay {
            VStack(spacing: 38) {
                Corners(moving: way.card == nil && !still).frame(width: 270, height: 270).accessibilityHidden(true)
                Text(way.busy ? "Looking for your team" : way.hint ?? "Point at the code on your computer")
                    .font(.body.weight(.semibold)).foregroundStyle(.white).multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true).padding(.horizontal, 24)
                    .shadow(radius: 6)
            }
            .opacity(way.card == nil ? 1 : 0.4)
            .accessibilityHidden(way.card != nil)
        }
        .safeAreaInset(edge: .bottom) {
            if let card = way.card {
                ViewThatFits(in: .vertical) {
                    said(card)
                    ScrollView { said(card) }
                }
            } else {
                Foot { Button("Type it instead") { way.byHand() }.buttonStyle(PlainWide(colour: .white)) }
            }
        }
        .animation(.spring(duration: 0.35), value: way.card)
        .toolbarColorScheme(.dark, for: .navigationBar)
    }

    private func said(_ card: WayIn.Card) -> some View {
        VStack(spacing: 6) {
            FaceView(id: "assistant", size: 56, state: .needs)
            Text(card.title).font(.title2.bold()).fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader).padding(.top, 8)
            Text(card.line).foregroundStyle(Theme.ink2).fixedSize(horizontal: false, vertical: true).padding(.bottom, 12)
            Button("Scan again") { way.card = nil }.buttonStyle(WideButton())
            Button("Type it instead") { way.byHand() }.buttonStyle(PlainWide())
        }
        .multilineTextAlignment(.center).foregroundStyle(Theme.ink)
        .padding(.horizontal, 22).padding(.top, 26).padding(.bottom, 14)
        .background(Theme.card, in: RoundedRectangle(cornerRadius: 40))
        .padding(.horizontal, 12).padding(.bottom, 4)
        .transition(.move(edge: .bottom))
        .accessibilityElement(children: .contain).accessibilityAddTraits(.isModal)
        .onAppear { AccessibilityNotification.ScreenChanged().post() }
    }
}

private struct Corners: View {
    let moving: Bool
    @State private var down = false

    var body: some View {
        ZStack {
            ForEach(0..<4, id: \.self) { at in
                Corner().stroke(.white, style: StrokeStyle(lineWidth: 4, lineCap: .round)).frame(width: 44, height: 44)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading).rotationEffect(.degrees(Double(at) * 90))
            }
            if moving {
                Capsule().fill(.white).frame(height: 2).padding(.horizontal, 22).shadow(color: .white.opacity(0.7), radius: 7)
                    .offset(y: down ? 100 : -100)
                    .onAppear { withAnimation(.easeInOut(duration: 2.2).repeatForever()) { down = true } }
                    .onDisappear { down = false }
            }
        }
    }
}

private struct Corner: Shape {
    func path(in box: CGRect) -> Path {
        Path { line in
            line.move(to: CGPoint(x: 0, y: box.maxY))
            line.addLine(to: CGPoint(x: 0, y: 22))
            line.addQuadCurve(to: CGPoint(x: 22, y: 0), control: .zero)
            line.addLine(to: CGPoint(x: box.maxX, y: 0))
        }
    }
}

struct IsThisYourTeam: View {
    let way: WayIn
    let team: Team

    var body: some View {
        ScrollView {
            VStack(spacing: 10) {
                TeamMark(team: team, size: 92).padding(.bottom, 16)
                Text("Is this your team?").foregroundStyle(Theme.ink2)
                Text(verbatim: team.name).font(.title2.bold()).accessibilityAddTraits(.isHeader)
                Text(verbatim: team.address.shown).foregroundStyle(Theme.ink2)
                ProblemLine(words: way.problem).padding(.top, 16)
            }
            .multilineTextAlignment(.center).frame(maxWidth: .infinity).padding(.horizontal, 30).padding(.top, 60)
        }
        .scrollBounceBehavior(.basedOnSize)
        .background(Theme.floor.ignoresSafeArea())
        .safeAreaInset(edge: .bottom) {
            Foot {
                Button("Continue") { Task { await way.askToBeLetIn() } }.buttonStyle(WideButton()).disabled(way.busy)
                Button("This is not my team") { way.scan() }.buttonStyle(PlainWide())
            }
        }
    }
}

/// The person reads the number here and types it on the computer. Only that lets this phone in.
struct TypeTheNumber: View {
    let way: WayIn
    let number: String

    var body: some View {
        ScrollView {
            VStack(spacing: 26) {
                HStack(spacing: 18) {
                    if case .team(let team)? = way.path.dropLast().last { TeamMark(team: team, size: 76) }
                    FaceView(id: "assistant", size: 76, state: .thinking)
                }
                Text("Type this number on your computer").font(.title2.bold()).frame(maxWidth: 280).accessibilityAddTraits(.isHeader)
                Text(verbatim: number).font(.system(size: 64, weight: .bold).monospacedDigit()).tracking(3)
                    .accessibilityLabel(number.map(String.init).joined(separator: " ")).accessibilityIdentifier("sign.number")
            }
            .multilineTextAlignment(.center).frame(maxWidth: .infinity).padding(.horizontal, 30).padding(.top, 60)
        }
        .scrollBounceBehavior(.basedOnSize)
        .background(Theme.floor.ignoresSafeArea())
        .navigationBarBackButtonHidden()
        .safeAreaInset(edge: .bottom) { Foot { Button("Cancel") { way.again() }.buttonStyle(PlainWide()) } }
        .task { await way.waitForTheYes() }
    }
}
