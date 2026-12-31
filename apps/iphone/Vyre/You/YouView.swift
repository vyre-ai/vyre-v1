import SwiftUI
import VyreKit

/// The person, their Spaces, and everything that is not one of the four pages.
struct YouView: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    @Environment(\.dynamicTypeSize) private var letters
    @State private var ai = Answer("engine.my_ai")

    private let tiles: [(String, String, Route)] = [
        ("Compute Manager", "desktopcomputer", .compute), ("Forum", "bubble.left.and.bubble.right", .page(.forum)), ("Projects", "folder", .page(.projects)),
        ("Tasks", "checkmark.circle", .page(.tasks)), ("Mail", "envelope", .page(.mail)), ("Calendar", "calendar", .page(.calendar)),
        ("Automations", "bolt", .page(.automations)), ("Records", "tablecells", .page(.records)), ("Vault", "lock", .page(.vault)),
    ]

    var body: some View {
        ScrollView {
            VStack(spacing: 0) {
                OwnMark(name: here.account.name, size: 84).accessibilityHidden(true)
                Text(verbatim: here.account.name).font(.title.bold()).padding(.top, 12).accessibilityAddTraits(.isHeader)
                Spaces().padding(.top, 2).padding(.bottom, 14)
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12), count: letters.isAccessibilitySize ? 2 : 3), spacing: 12) {
                    ForEach(tiles, id: \.0) { name, symbol, route in
                        Button { here.go(route) } label: { Tile(name: name, symbol: symbol) }.buttonStyle(Shrink())
                    }
                }
                .padding(.horizontal, 16).padding(.bottom, 14)
                RowBox {
                    row("sparkle", "AI accounts", AccountWords.left(ai.json), .accounts)
                    BoxHair()
                    row("powerplug", "Skills & Connectors", "", .skills)
                    BoxHair()
                    row("gearshape", "Settings", "", .settings)
                    BoxHair()
                    AwayRow()
                }
                Button("Sign out") { Task { await model.signOut() } }
                    .buttonStyle(Quiet(wide: true)).padding(.top, 14)
                Text(AppInfo.versionLine).font(.footnote).foregroundStyle(Theme.ink3)
            }
            .foregroundStyle(Theme.ink)
            .padding(.bottom, 30)
        }
        .background(Theme.floor.ignoresSafeArea())
        .navigationBarTitleDisplayMode(.inline)
        .follows(here.session, ai)
    }

    private func row(_ symbol: String, _ name: String, _ value: String, _ page: YouPage) -> some View {
        Button { here.go(.page(page)) } label: { BoxRow(symbol: symbol, name: name, value: value) }.buttonStyle(RowPress())
    }
}

private struct Tile: View {
    let name: String
    let symbol: String

    var body: some View {
        VStack(spacing: 8) {
            Image(systemName: symbol).font(.system(size: 22)).frame(height: 26).accessibilityHidden(true)
            Text(verbatim: name).font(.footnote.weight(.semibold)).multilineTextAlignment(.center).lineLimit(2).minimumScaleFactor(0.7)
        }
        .foregroundStyle(Theme.ink)
        .padding(.horizontal, 6)
        .frame(maxWidth: .infinity, minHeight: 90)
        .card(24)
        .contentShape(Rectangle())
    }
}

/// The Spaces this iPhone is signed in to, by name, and one more.
private struct Spaces: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here

    var body: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 22) {
                Text(verbatim: here.space).fontWeight(.semibold).accessibilityAddTraits(.isSelected)
                ForEach(model.others) { account in
                    Button { Task { await model.turn(to: account) } } label: { OtherSpace(account: account) }.buttonStyle(Quiet())
                }
                Button { model.addSpace() } label: { Image(systemName: "plus").frame(minWidth: 44) }
                    .buttonStyle(Quiet()).accessibilityLabel("Sign in to another Space")
            }
            .padding(.horizontal, 22)
        }
        .scrollIndicators(.hidden)
        .fixedSize(horizontal: false, vertical: true)
        .defaultScrollAnchor(.center)
        .frame(maxWidth: .infinity)
    }
}

/// A Space that is not open now, by the name it had when it was.
private struct OtherSpace: View {
    @Environment(AppModel.self) private var model
    let account: Account
    @State private var about = Answer("spaces.get")

    var body: some View {
        let name = about.json["space"]["name"].text
        Text(verbatim: name.isEmpty ? account.address.url.host() ?? account.name : name)
            .task {
                if let session = await model.session(account) { await about.follow(session) }
            }
    }
}

private struct AwayRow: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    @State private var away = Answer("notifications.away.get")
    @State private var sending = false

    var body: some View {
        let on = Binding(get: { away.json["away"].isTrue }, set: { set($0) })
        Toggle(isOn: on) {
            HStack(spacing: 16) {
                Image(systemName: "cup.and.saucer").font(.system(size: 18)).foregroundStyle(Theme.ink2).frame(width: 24).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text("Away").font(.body.weight(.medium))
                    if away.json["away"].isTrue {
                        Text(away.json["until"].number.map { "Back \(When.until($0))" } ?? "Only what can not wait reaches you")
                            .font(.subheadline).foregroundStyle(Theme.ink3)
                    }
                }
            }
        }
        .tint(Theme.on)
        .disabled(!away.known || sending)
        .padding(.horizontal, 18).padding(.vertical, 8).frame(minHeight: 56)
        .follows(here.session, away)
    }

    private func set(_ on: Bool) {
        sending = true
        Task {
            defer { sending = false }
            do {
                try await here.session.ask(on ? "notifications.away.set" : "notifications.away.clear")
            } catch { model.said = AppModel.words(error) }
            await here.session.lookAgain("notifications.away.get", "devices.presence")
        }
    }
}
