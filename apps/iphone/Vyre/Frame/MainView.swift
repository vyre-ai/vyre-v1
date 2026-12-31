import SwiftUI
import VyreKit

/// Everything a signed-in person has: four pages side by side, and what opens from them.
struct MainView: View {
    @Environment(AppModel.self) private var model
    @State private var here: Here
    @Namespace private var grow

    init(session: Session, account: Account) {
        _here = State(initialValue: Here(session: session, account: account))
    }

    var body: some View {
        NavigationStack(path: $here.path) {
            FourPages()
                .toolbar(.hidden, for: .navigationBar)
                .navigationDestination(for: Route.self) { RoutePage(route: $0) }
        }
        .overlay(alignment: .bottom) { ToastLine(toast: $here.toast) }
        .sheet(item: $here.sheet, onDismiss: here.left) { SheetPage(sheet: $0).environment(here).environment(\.grow, grow) }
        .fullScreenCover(item: $here.cover, onDismiss: here.left) { CoverPage(cover: $0).environment(here) }
        .modifier(SignOutQuestion())
        .alert(model.said ?? "", isPresented: Binding(get: { model.said != nil }, set: { if !$0 { model.said = nil } })) {}
        .environment(here)
        .environment(\.grow, grow)
        .follows(here.session, here.needs, every: 8)
        .follows(here.session, here.working, here.agents, here.about)
        .follows(here.session, here.machines, every: 30)
    }
}

/// What each step further in shows.
private struct RoutePage: View {
    let route: Route

    var body: some View {
        switch route {
        case .chat(let id): ChatPlace(id: id)
        case .folder(let id, let name): FolderPage(id: id, name: name)
        case .place(let place): PlacePage(place: place)
        case .project(let id): ProjectPage(id: id)
        case .you: YouView()
        case .page(let page): YouPageView(page: page)
        case .compute: ComputePage()
        case .computer(let id): ComputerPage(id: id)
        case .terminal(let id): TerminalPage(id: id)
        case .screens: ScreensPage()
        }
    }
}

private struct SheetPage: View {
    @Environment(\.grow) private var grow
    let sheet: Sheet

    var body: some View {
        switch sheet {
        case .ask(let id): AskPlace(id: id)
        case .chat(let id): ChatDetails(id: id).grown("chat", grow)
        case .agent(let id): AgentCard(id: id)
        case .person(let id): PersonCard(id: id)
        case .task(let id): TaskCard(id: id)
        case .file(let file): FileCard(file: file)
        }
    }
}

private struct CoverPage: View {
    let cover: Cover

    var body: some View {
        switch cover {
        case .new(let start): NewPage(start: start)
        case .search: SearchPage()
        }
    }
}

/// Asked when a sign-out would lose words that only this phone has.
private struct SignOutQuestion: ViewModifier {
    @Environment(AppModel.self) private var model

    func body(content: Content) -> some View {
        content.confirmationDialog(
            "Sign out and lose what was not sent?", isPresented: .constant(model.losing != nil), titleVisibility: .visible
        ) {
            Button("Sign out", role: .destructive) {
                model.losing = nil
                Task { await model.signOut(losingUnsent: true) }
            }
            Button("Stay signed in", role: .cancel) { model.losing = nil }
        } message: {
            Text(model.losing == 1 ? "1 message is only on this iPhone." : "\(model.losing ?? 0) messages are only on this iPhone.")
        }
    }
}
