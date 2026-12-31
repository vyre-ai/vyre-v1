import SwiftUI
import VyreKit

/// Where files can be.
enum Place: Hashable {
    /// Everybody's files in this Space.
    case shared
    /// One of the person's own computers, by its id.
    case computer(String, String)
}

/// The folders worked in lately, and the places files are in.
struct FilesPage: View {
    @Environment(Here.self) private var here
    @State private var lately = Answer("files.list", ["changed": true, "limit": 30])
    @State private var tree = Answer("files.tree")
    @State private var mounts = Answer("mounts.list", ["limit": 100])

    var body: some View {
        let folders = lately.json["files"].list.map { $0["folderId"].text }.unique.prefix(3)
        let own = here.machines.json["machines"].list.filter { $0["mine"].isTrue && $0["kind"].text == "computer" }
        let drives = mounts.json["mounts"].list.filter { !["local", "github"].contains($0["kind"].text) }
        let personal = tree.json["roots"].list.first { $0["key"].text == "personal" }?["folderId"].text ?? ""
        MainPage(title: "Files") {
            if !folders.isEmpty {
                Heading("Lately")
                ForEach(folders, id: \.self) { LatelyRow(id: $0, first: $0 == folders.first, name: $0 == personal ? "Only you" : nil) }
            }
            Heading("Places")
            if tree.known {
                place(here.space, "Everybody's files", .place(.shared)) { ComputerMark(["kind": "space"], width: 42) }
                if !personal.isEmpty {
                    Hair()
                    place("Only you", "", .folder(personal, "Only you")) { Square(symbol: "person") }
                }
                ForEach(own, id: \.["machineId"].text) { machine in
                    let on = machine["online"].isTrue
                    Hair()
                    place(machine.machineName, on ? machine.machineKind : machine.asleepWords, .place(.computer(machine["machineId"].text, machine.machineName))) {
                        ComputerMark(machine, width: 42)
                    }
                    .opacity(on ? 1 : 0.45)
                }
                ForEach(drives, id: \.["mountId"].text) { drive in
                    Hair()
                    place(drive["name"].text, drive.mountWords, .folder(drive["folderId"].text, drive["name"].text)) { Square(symbol: "cloud") }
                }
            } else {
                Calm(answer: tree, empty: "")
            }
        }
        .follows(here.session, lately, tree, mounts)
    }

    private func place(_ name: String, _ note: String, _ route: Route, @ViewBuilder mark: () -> some View) -> some View {
        Button { here.go(route) } label: { Line(title: name, note: note, lead: mark) { Arrow() } }.buttonStyle(RowPress())
    }
}

extension JSON {
    /// What a drive says about itself when not all is well.
    var mountWords: String {
        switch self["state"].text {
        case "syncing": "Bringing in changes"
        case "paused": "Paused"
        case "failing": "Not connected now"
        case "device_offline": "Its computer is asleep"
        default: ""
        }
    }

    /// "4 files", "2 folders", "4 files, 1 folder".
    var insideWords: String {
        let (files, folders) = (self["fileCount"].count, self["folderCount"].count)
        let parts = [files > 0 ? (files == 1 ? "1 file" : "\(files) files") : "", folders > 0 ? (folders == 1 ? "1 folder" : "\(folders) folders") : ""]
        let words = parts.filter { !$0.isEmpty }.joined(separator: ", ")
        return words.isEmpty ? "Empty" : words
    }
}

extension Array where Element: Hashable {
    var unique: [Element] {
        var seen = Set<Element>()
        return filter { seen.insert($0).inserted }
    }
}

/// A folder something changed in lately.
private struct LatelyRow: View {
    @Environment(Here.self) private var here
    let id: String
    let first: Bool
    let name: String?
    @State private var folder: Answer

    init(id: String, first: Bool, name: String?) {
        (self.id, self.first, self.name) = (id, first, name)
        _folder = State(initialValue: Answer("files.folder.get", ["folderId": .string(id)]))
    }

    var body: some View {
        let one = folder.json["folder"]
        Group {
            if folder.known {
                VStack(spacing: 0) {
                    if !first { Hair() }
                    FolderRow(folder: one, note: [one.pathWords, one.insideWords].filter { !$0.isEmpty }.joined(separator: ", "), name: name)
                }
            } else {
                Color.clear.frame(height: folder.look.failed == nil ? 58 : 0)
            }
        }
        .follows(here.session, folder)
    }
}

struct FolderRow: View {
    @Environment(Here.self) private var here
    let folder: JSON
    let note: String
    /// What this place calls the folder, when that is not its own name.
    var name: String?

    var body: some View {
        let name = name ?? folder["name"].text
        Button { here.go(.folder(folder["folderId"].text, name)) } label: {
            Line(title: name, note: note) { Square(symbol: "folder") } end: { Arrow() }
        }
        .buttonStyle(RowPress())
    }
}

struct FileRow: View {
    @Environment(Here.self) private var here
    let file: JSON

    var body: some View {
        Button { here.show(.file(FileRef(file))) } label: {
            Line(title: file["name"].text, note: "\(FileKind.size(file["size"].count)), \(When.short(When.date(file["updatedAt"].number ?? 0)))") {
                Square(symbol: FileKind.symbol(name: file["name"].text, kind: file["kind"].text))
            }
        }
        .buttonStyle(RowPress())
        .accessibilityHint("Opens the file")
    }
}
