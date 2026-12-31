import SwiftUI
import VyreKit

/// Everybody's files, or the folders of one computer that are in Vyre.
struct PlacePage: View {
    @Environment(Here.self) private var here
    let place: Place

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                switch place {
                case .shared: SharedFolders()
                case .computer(let id, _): ComputerFolders(id: id)
                }
            }
            .padding(.vertical, 8)
        }
        .background(Theme.floor.ignoresSafeArea())
        .navigationTitle(name).navigationBarTitleDisplayMode(.inline)
    }

    private var name: String {
        switch place {
        case .shared: here.space
        case .computer(_, let name): name
        }
    }
}

/// The projects by their own names, then the other folders that have something in them.
private struct SharedFolders: View {
    @Environment(Here.self) private var here
    @State private var tree = Answer("files.tree")
    @State private var projects = Answer("projects.list", ["limit": 100])

    var body: some View {
        let folders = projects.json["projects"].list.filter { !$0["folderId"].text.isEmpty && $0["archivedAt"].number == nil }
        let others = tree.json["roots"].list.filter {
            $0["kind"].text == "folder" && $0["count"].count > 0 && !["personal", "projects", "agent_template"].contains($0["key"].text)
        }
        Group {
            if !folders.isEmpty {
                Heading("Projects")
                ForEach(folders, id: \.["projectId"].text) { project in
                    if project != folders.first { Hair() }
                    row(project["title"].text, "", project["folderId"].text)
                }
            }
            if !others.isEmpty {
                Heading("More")
                ForEach(others, id: \.["key"].text) { root in
                    if root != others.first { Hair() }
                    row(root["title"].text, root["count"].count == 1 ? "1 thing" : "\(root["count"].count) things", root["folderId"].text)
                }
            }
            if folders.isEmpty && others.isEmpty { Calm(answer: tree, empty: "Nothing here yet.") }
        }
        .follows(here.session, tree, projects)
    }

    private func row(_ name: String, _ note: String, _ id: String) -> some View {
        Button { here.go(.folder(id, name)) } label: {
            Line(title: name, note: note) { Square(symbol: "folder") } end: { Arrow() }
        }
        .buttonStyle(RowPress())
    }
}

private struct ComputerFolders: View {
    @Environment(Here.self) private var here
    let id: String
    @State private var mounts = Answer("mounts.list", ["kind": "local", "limit": 100])

    var body: some View {
        let machine = here.machines.json["machines"].list.first { $0["machineId"].text == id }
        let asleep = machine.map { !$0["online"].isTrue } ?? false
        let folders = mounts.json["mounts"].list.filter { "device:" + $0["fromDevice"].text == id }
        Group {
            if asleep, let machine {
                Text("\(machine.asleepWords). Its files can not be opened until it wakes up.")
                    .font(.subheadline).foregroundStyle(Theme.ink3).padding(.horizontal, 22).padding(.vertical, 10)
            }
            ForEach(folders, id: \.["mountId"].text) { mount in
                if mount != folders.first { Hair() }
                Button { here.go(.folder(mount["folderId"].text, mount["name"].text)) } label: {
                    Line(title: mount["name"].text, note: mount["localPath"].text) { Square(symbol: "folder") } end: { Arrow() }
                }
                .buttonStyle(RowPress()).disabled(asleep).opacity(asleep ? 0.45 : 1)
            }
            if folders.isEmpty, !asleep {
                Calm(answer: mounts, empty: "No folder of this computer is in Vyre yet. Add one in Vyre on that computer.")
            }
        }
        .follows(here.session, mounts)
    }
}
