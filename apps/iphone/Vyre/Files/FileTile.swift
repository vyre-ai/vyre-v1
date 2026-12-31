import SwiftUI
import VyreKit

/// A file in a chat: a picture as itself, everything else with its sign and name. A press opens it.
struct FileTile: View {
    @Environment(Here.self) private var here
    let file: Made
    @State private var facts: Answer
    @State private var picture: UIImage?

    init(file: Made) {
        self.file = file
        _facts = State(initialValue: Answer("files.get", ["fileId": .string(file.id)]))
    }

    var body: some View {
        let one = facts.json["file"]
        let name = one["name"].text.nonEmpty ?? file.title.nonEmpty ?? "A file"
        Group {
            if case .refused = facts.look.failed, !facts.known {
                Text("A file you may not open").font(.footnote).foregroundStyle(Theme.ink3)
            } else {
                Button { here.show(.file(facts.known ? FileRef(one) : FileRef(id: file.id, name: name))) } label: {
                    if let picture {
                        Image(uiImage: picture).resizable().scaledToFill()
                            .frame(width: Self.wide, height: Self.tall(picture))
                            .clipShape(RoundedRectangle(cornerRadius: 20))
                            .overlay { RoundedRectangle(cornerRadius: 20).strokeBorder(Theme.ink.opacity(0.08)) }
                            .contentShape(Rectangle())
                    } else {
                        HStack(spacing: 12) {
                            Square(symbol: FileKind.symbol(name: name, kind: one["kind"].text))
                            VStack(alignment: .leading, spacing: 2) {
                                Text(verbatim: name).font(.subheadline.weight(.semibold)).lineLimit(2)
                                if facts.known { Text(Self.note(one)).font(.footnote).foregroundStyle(Theme.ink3).lineLimit(1) }
                            }
                            .frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .foregroundStyle(Theme.ink)
                        .padding(10).frame(width: Self.wide)
                        .background(Theme.card, in: RoundedRectangle(cornerRadius: 20))
                        .overlay { RoundedRectangle(cornerRadius: 20).strokeBorder(Theme.ink.opacity(0.08)) }
                    }
                }
                .buttonStyle(Shrink())
                .accessibilityLabel(name)
                .accessibilityHint("Opens it")
            }
        }
        .follows(here.session, facts)
        .task(id: facts.json["file"]["version"].count) { await draw() }
    }

    private static let wide: CGFloat = 250
    /// A picture larger than this is opened, not drawn here.
    private static let most = 20_000_000

    private static func tall(_ picture: UIImage) -> CGFloat {
        min(320, max(90, wide * picture.size.height / max(picture.size.width, 1)))
    }

    /// "Page, version 3, 12 kB".
    private static func note(_ file: JSON) -> String {
        [FileKind.word(file["kind"].text), file["version"].count > 1 ? "version \(file["version"].count)" : "", file["size"].count > 0 ? FileKind.size(file["size"].count) : ""]
            .filter { !$0.isEmpty }.joined(separator: ", ")
    }

    private func draw() async {
        let one = facts.json["file"]
        guard one["kind"].text == "image", one["size"].count < Self.most, one["source"]["mountId"].text.isEmpty else { return }
        guard let url = try? await here.session.file(file.id, version: one["version"].count, name: one["name"].text) else { return }
        picture = await Pictures.read(url, longest: 960)
    }
}
