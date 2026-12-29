import SwiftUI
import VyreKit

struct ChatListView: View {
    @Environment(AppModel.self) private var model
    let session: Session
    let account: Account
    @State private var path: [String] = []

    var body: some View {
        @Bindable var model = model
        NavigationStack(path: $path) {
            content
                .safeAreaInset(edge: .bottom, spacing: 0) { StartBox(session: session) { path.append($0) } }
                .background(Theme.floor)
                .navigationTitle("Chats")
                // by id: a chat keeps its place on screen when the list moves it to another day
                .navigationDestination(for: String.self) { id in
                    // a chat just started is on the list a moment later
                    if let row = row(id) { ChatView(session: session, account: account, row: row) } else { ProgressView() }
                }
                .toolbar {
                    ToolbarItem(placement: .topBarTrailing) {
                        Menu {
                            Section(account.name) {
                                Button("Sign out", systemImage: "rectangle.portrait.and.arrow.right") {
                                    Task { await model.signOut() }
                                }
                            }
                        } label: {
                            Text(Self.initials(account.name)).font(.subheadline.weight(.semibold))
                        }
                        .accessibilityLabel("You")
                    }
                }
                .confirmationDialog(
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

    private func row(_ id: String) -> ChatRow? {
        guard let list = model.list else { return nil }
        return [list.starred, list.today, list.yesterday, list.earlier, list.archived].joined().first { $0.threadId == id }
    }

    static func initials(_ name: String) -> String {
        name.split(separator: " ").prefix(2).compactMap(\.first).map(String.init).joined().uppercased()
    }

    @ViewBuilder private var content: some View {
        if let list = model.list {
            let groups = [("Starred", list.starred), ("Today", list.today), ("Yesterday", list.yesterday), ("Earlier", list.earlier)]
                .filter { !$0.1.isEmpty }
            if groups.isEmpty {
                ContentUnavailableView("No chats yet", systemImage: "bubble")
            } else {
                List {
                    LineNote(line: model.line).listRowSeparator(.hidden).listRowBackground(Theme.floor)
                    ForEach(groups, id: \.0) { title, rows in
                        Section {
                            ForEach(rows) { row in
                                // a button, not a link: the design has no arrow at the end of a row
                                Button { path.append(row.threadId) } label: { ChatRowView(row: row).contentShape(Rectangle()) }
                                    .buttonStyle(.plain)
                                    .listRowSeparator(.hidden)
                                    .listRowBackground(Theme.floor)
                            }
                        } header: {
                            Text(title).font(.title3.bold()).foregroundStyle(Theme.ink).textCase(nil)
                        }
                    }
                }
                .listStyle(.plain)
                .scrollContentBackground(.hidden)
            }
        } else {
            VStack(spacing: 12) {
                ProgressView()
                LineNote(line: model.line)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }
}

/// Said only when what is on screen may be old.
struct LineNote: View {
    let line: Session.Line

    var body: some View {
        switch line {
        case .connecting: note("Connecting", "wifi.exclamationmark")
        case .tooOld: note("This Vyre needs a newer app.", "arrow.down.circle")
        case .live, .paused, .signedOut: EmptyView()
        }
    }

    private func note(_ words: String, _ symbol: String) -> some View {
        Label(words, systemImage: symbol).font(.footnote).foregroundStyle(Theme.ink3)
    }
}

private struct ChatRowView: View {
    @Environment(AppModel.self) private var model
    let row: ChatRow

    var body: some View {
        HStack(spacing: 14) {
            if let agent = row.agents.first {
                AgentFace(id: agent, size: 44, state: row.working ? .working : .idle)
            } else {
                Text(ChatListView.initials(row.title))
                    .font(.subheadline.weight(.semibold))
                    .frame(width: 44, height: 44)
                    .background(Theme.soft, in: Circle())
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(row.title).font(.body.weight(.semibold)).lineLimit(1)
                if let preview = row.preview, !preview.isEmpty {
                    Text(preview).font(.subheadline).foregroundStyle(Theme.ink3).lineLimit(1)
                }
            }
            Spacer(minLength: 4)
            VStack(alignment: .trailing, spacing: 6) {
                Text(When.short(When.date(row.lastAt))).font(.footnote).foregroundStyle(Theme.ink3)
                if row.unread > 0 {
                    Circle().fill(Theme.ink).frame(width: 9, height: 9).accessibilityLabel("Unread")
                }
            }
        }
        .foregroundStyle(Theme.ink)
        .frame(minHeight: 54)
    }
}
