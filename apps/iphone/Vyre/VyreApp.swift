import SwiftUI

@main
struct VyreApp: App {
    @State private var model = AppModel()
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            root
                .environment(model)
                .tint(Theme.ink)
                .task { await model.start() }
                .onAppear {
                    // opened anew counts as having been away
                    Lock.one.away()
                    if Lock.one.shut { Curtain.one.close() }
                }
                .onChange(of: phase) { _, next in
                    switch next {
                    case .active: Curtain.one.open()
                    case .background:
                        Lock.one.away()
                        Curtain.one.close()
                    default: Curtain.one.close()
                    }
                    if next == .active { Task { await model.front() } }
                    if next == .background { Task { await model.back() } }
                }
        }
    }
}

extension VyreApp {
    @ViewBuilder private var root: some View {
        #if DEBUG
            if CommandLine.arguments.contains("-scroll-check") { ScrollCheck() } else { RootView() }
        #else
            RootView()
        #endif
    }
}

struct RootView: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        switch model.stage {
        case .starting: Theme.floor.ignoresSafeArea()
        case .locked:
            ContentUnavailableView("Unlock your iPhone", systemImage: "lock", description: Text("Then open Vyre again."))
        case .signIn: WayInView(way: model.way)
        case .ready(let session, let account):
            MainView(session: session, account: account).id(account.id)
        }
    }
}
