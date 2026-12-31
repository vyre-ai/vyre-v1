import SwiftUI
import VyreKit

/// The quiet line under the faces: the folder, the computer, and who sees it. Each word can be pressed.
struct SetUp: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let making: Bool
    @Binding var everyone: Bool
    @Binding var folder: FolderRef?
    @Binding var runsOn: RunsOn?
    @Binding var people: [String]
    @State private var asking: Asking?

    private enum Asking: String, Identifiable { case folder, computer, people; var id: Self { self } }

    var body: some View {
        // two rows when the letters are large
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 20) { words }
            VStack(spacing: 0) { words }
        }
        .font(.subheadline).foregroundStyle(Theme.ink3)
        .frame(maxWidth: .infinity).padding(.vertical, 4)
        .sheet(item: $asking) { what in
            switch what {
            case .folder: PickFolder(folder: $folder)
            case .computer: PickComputer(runsOn: $runsOn, shared: !people.isEmpty)
            case .people: PickPeople(people: $people)
            }
        }
    }

    @ViewBuilder private var words: some View {
        if !making {
            word(folder?.name ?? "No folder", "The folder") { asking = .folder }
            word(!people.isEmpty ? "Runs on the server" : runsOn.map { "Runs on \($0.name)" } ?? "Any computer", "The computer") { asking = .computer }
        }
        if making {
            word(everyone ? "Everyone here" : "Only you", "Who sees it") { everyone.toggle() }
        } else {
            word(who, "Who sees it") { asking = .people }
        }
    }

    private var who: String {
        switch people.count {
        case 0: "Only you"
        case 1: "You and \(model.name(Party(kind: "person", id: people[0])).firstWord)"
        default: "You and \(people.count) others"
        }
    }

    private func word(_ text: String, _ hint: String, _ press: @escaping () -> Void) -> some View {
        Button(action: press) {
            Text(verbatim: text).lineLimit(1).frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint(hint)
    }
}

extension String {
    var firstWord: String { split(separator: " ").first.map(String.init) ?? self }
}

/// A half page with a name and rows to pick from.
struct PickSheet<Content: View>: View {
    let title: String
    var note = ""
    @ViewBuilder var content: Content
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if !note.isEmpty { Text(note).font(.subheadline).foregroundStyle(Theme.ink3).padding(.horizontal, 22).padding(.bottom, 8) }
                    content
                }
                .padding(.vertical, 8)
            }
            .navigationTitle(title).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button("Close", systemImage: "xmark") { dismiss() }.labelStyle(.iconOnly) }
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .presentationBackground(Theme.card)
    }
}

/// One thing to pick, with a check when it is the one.
struct PickRow<Lead: View>: View {
    let title: String
    var note = ""
    var time = ""
    let on: Bool
    @ViewBuilder var lead: Lead
    let press: () -> Void

    var body: some View {
        Button(action: press) {
            Line(title: title, note: note, time: time) { lead } end: {
                Image(systemName: "checkmark").font(.body.weight(.semibold)).foregroundStyle(Theme.ink).opacity(on ? 1 : 0)
            }
        }
        .buttonStyle(RowPress())
        .accessibilityAddTraits(on ? .isSelected : [])
    }
}

private struct PickComputer: View {
    @Environment(Here.self) private var here
    @Environment(\.dismiss) private var dismiss
    @Binding var runsOn: RunsOn?
    let shared: Bool

    var body: some View {
        PickSheet(title: "Where it runs", note: shared ? "A chat with other people runs on the server." : "") {
            if !shared {
                PickRow(title: "Any computer", note: "Vyre picks one with room", on: runsOn == nil) { Square(symbol: "sparkle") } press: { pick(nil) }
                ForEach(here.machines.json["machines"].list.compactMap { one in RunsOn(one).map { ($0, one) } }, id: \.0.id) { place, machine in
                    Hair()
                    PickRow(title: place.name, note: machine.roomWords, on: runsOn?.id == place.id) {
                        ComputerMark(machine, width: 42)
                    } press: { pick(place) }
                }
                if !here.machines.known { Calm(answer: here.machines, empty: "") }
            }
        }
    }

    private func pick(_ next: RunsOn?) {
        runsOn = next
        dismiss()
    }
}

private struct PickPeople: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    @Binding var people: [String]
    @State private var all = Answer("access.principals.list", ["kind": "person", "status": "active", "limit": 100])

    var body: some View {
        PickSheet(title: "Who sees it") {
            PickRow(title: "Only you", on: people.isEmpty) { OwnMark(name: here.account.name, size: 42) } press: { people = [] }
            ForEach(all.json["principals"].list.filter { $0["id"].text != here.account.personId }, id: \.["id"].text) { person in
                let id = person["id"].text
                Hair()
                PickRow(title: person["name"].text, on: people.contains(id)) {
                    PersonMark(id: id, name: person["name"].text)
                } press: {
                    if let at = people.firstIndex(of: id) { people.remove(at: at) } else { people.append(id) }
                }
            }
            if !all.known { Calm(answer: all, empty: "") }
        }
        .follows(here.session, all)
    }
}

/// Folders by name: the ones worked in lately, or found by what is typed.
private struct PickFolder: View {
    @Environment(Here.self) private var here
    @Environment(\.dismiss) private var dismiss
    @Binding var folder: FolderRef?
    @State private var words = ""
    @State private var found: [JSON] = []
    @State private var own = Answer("files.list", ["section": "personal", "limit": 100])
    @State private var projects = Answer("projects.list", ["mine": true, "limit": 50])

    var body: some View {
        PickSheet(title: "Folder") {
            TextField("Find a folder", text: $words)
                .padding(.horizontal, 16).frame(minHeight: 44)
                .background(Theme.soft, in: Capsule()).padding(.horizontal, 20).padding(.bottom, 8)
                .autocorrectionDisabled()
            if words.trimmed.isEmpty {
                PickRow(title: "No folder", on: folder == nil) { Square(symbol: "bubble.left") } press: { pick(nil) }
                ForEach(own.json["folders"].list, id: \.["folderId"].text) { row($0, "Only you") }
                ForEach(projects.json["projects"].list, id: \.["projectId"].text) { project in
                    Hair()
                    PickRow(title: project["title"].text, note: "Project", on: folder?.id == project["folderId"].text) {
                        Square(symbol: "folder")
                    } press: { pick(FolderRef(id: project["folderId"].text, name: project["title"].text)) }
                }
            } else if found.isEmpty {
                Text("No folder with this name.").font(.subheadline).foregroundStyle(Theme.ink3).padding(22)
            } else {
                ForEach(found, id: \.["folderId"].text) { row($0, $0.pathWords) }
            }
        }
        .follows(here.session, own, projects)
        .task(id: words) {
            try? await Task.sleep(for: .seconds(0.25))
            guard !Task.isCancelled, !words.trimmed.isEmpty else { return }
            let got = try? await here.session.ask("files.folder.search", ["q": .string(words.trimmed), "scope": "folders", "limit": 20])
            if !Task.isCancelled { found = got?["folders"].list ?? [] }
        }
    }

    @ViewBuilder private func row(_ one: JSON, _ note: String) -> some View {
        Hair()
        PickRow(title: one["name"].text, note: note, on: folder?.id == one["folderId"].text) { Square(symbol: "folder") } press: {
            pick(FolderRef(id: one["folderId"].text, name: one["name"].text))
        }
    }

    private func pick(_ next: FolderRef?) {
        folder = next
        dismiss()
    }
}

extension JSON {
    /// Where a folder is, in words: "Only you" for the person's own files, and no last name, which stands above it.
    var pathWords: String {
        let parts = self["path"].text.split(separator: "/").dropLast().map(String.init)
        return parts.enumerated().map { $0 == 0 && $1 == "Personal" ? "Only you" : $1 }.joined(separator: ", ")
    }
}
