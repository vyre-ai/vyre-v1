import QuickLook
import SwiftUI
import VyreKit

struct FileRef: Hashable {
    let id: String
    let name: String
    var note = ""
    var kind = ""
    var size = 0
    /// A drive's file is fetched by the server before it can be read.
    var fromDrive = false

    init(id: String, name: String) { (self.id, self.name) = (id, name) }

    init(_ file: JSON) {
        id = file["fileId"].text
        name = file["name"].text
        kind = file["kind"].text
        size = file["size"].count
        fromDrive = !file["source"]["mountId"].text.isEmpty
        note = [size > 0 ? FileKind.size(size) : "", file["updatedAt"].number.map { When.short(When.date($0)) } ?? ""]
            .filter { !$0.isEmpty }.joined(separator: ", ")
    }
}

/// A file: what is in it, and what can be done with it.
struct FileCard: View {
    @Environment(Here.self) private var here
    @Environment(\.dismiss) private var dismiss
    let file: FileRef
    @State private var url: URL?
    @State private var picture: UIImage?
    @State private var folder: FolderRef?
    @State private var part = 0.0
    @State private var trouble: String?

    var body: some View {
        NavigationStack {
            Group {
                if let url {
                    if let picture {
                        PictureView(picture: picture, name: file.name).ignoresSafeArea(edges: .bottom)
                    } else if let page = Self.page(url) {
                        ScrollView { MarkdownText(text: page).padding(20).frame(maxWidth: .infinity, alignment: .leading) }
                    } else if QLPreviewController.canPreview(url as NSURL) {
                        Preview(url: url).ignoresSafeArea(edges: .bottom)
                    } else {
                        said("This iPhone can not show this kind of file. Share it to an app that can.")
                    }
                } else if let trouble {
                    said(trouble)
                } else {
                    VStack(spacing: 16) {
                        Square(symbol: FileKind.symbol(name: file.name, kind: file.kind), size: 84)
                        ProgressView(value: part).frame(width: 140).tint(Theme.ink)
                        Text("Opening").font(.subheadline).foregroundStyle(Theme.ink3)
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                HStack(spacing: 10) {
                    if let url {
                        ShareLink(item: url) { Text("Share") }.buttonStyle(Wide(go: false))
                    }
                    Button("Ask about it") { here.new(NewStart(folder: folder, fileId: file.id, fileName: file.name)) }.buttonStyle(Wide())
                }
                .padding(.horizontal, 16).padding(.vertical, 10)
                .background(Theme.card)
            }
            .background(Theme.card)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button("Close", systemImage: "xmark") { dismiss() }.labelStyle(.iconOnly) }
                ToolbarItem(placement: .principal) {
                    VStack(spacing: 1) {
                        Text(verbatim: file.name).font(.subheadline.weight(.semibold)).lineLimit(1).truncationMode(.middle)
                        if !file.note.isEmpty { Text(file.note).font(.caption).foregroundStyle(Theme.ink3) }
                    }
                }
            }
        }
        .task { await open() }
    }

    /// A page written in Markdown is laid out; the system would show its marks.
    private static func page(_ url: URL) -> String? {
        guard ["md", "markdown"].contains(url.pathExtension.lowercased()), let data = try? Data(contentsOf: url), data.count < 400_000 else { return nil }
        return String(data: data, encoding: .utf8)
    }

    private func said(_ words: String) -> some View {
        VStack(spacing: 16) {
            Square(symbol: FileKind.symbol(name: file.name, kind: file.kind), size: 84)
            Text(words).font(.subheadline).foregroundStyle(Theme.ink3).multilineTextAlignment(.center).padding(.horizontal, 40)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func open() async {
        guard url == nil else { return }
        do {
            let fresh = try await here.session.ask("files.get", ["fileId": .string(file.id)])["file"]
            if file.fromDrive || !fresh["source"]["mountId"].text.isEmpty {
                let got = try await here.session.ask("mounts.open", ["fileId": .string(file.id)])
                if got["offline"].isTrue { trouble = "The computer this file is on is asleep."; return }
            }
            let place = try await here.session.file(file.id, version: fresh["version"].count, name: file.name) { done in
                Task { @MainActor in part = done }
            }
            if Pictures.draws(place) { picture = await Pictures.read(place, longest: 3200) }
            url = place
            let home = fresh["folderId"].text
            if let found = try? await here.session.ask("files.folder.get", ["folderId": .string(home)])["folder"], !found["parentId"].text.isEmpty {
                folder = FolderRef(id: home, name: found["name"].text)
            }
        } catch is CancellationError {
        } catch {
            trouble = AppModel.words(error)
        }
    }
}

/// The system's own look into a file.
private struct Preview: UIViewControllerRepresentable {
    let url: URL

    func makeCoordinator() -> Source { Source(url: url) }

    func makeUIViewController(context: Context) -> QLPreviewController {
        let page = QLPreviewController()
        page.dataSource = context.coordinator
        return page
    }

    func updateUIViewController(_: QLPreviewController, context _: Context) {}

    final class Source: NSObject, QLPreviewControllerDataSource {
        let url: URL
        init(url: URL) { self.url = url }
        func numberOfPreviewItems(in _: QLPreviewController) -> Int { 1 }
        func previewController(_: QLPreviewController, previewItemAt _: Int) -> any QLPreviewItem { url as NSURL }
    }
}
