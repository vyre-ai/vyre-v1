import SwiftUI
import UniformTypeIdentifiers
import VyreKit

/// Something that goes with the words: a photo or a file, or a file Vyre has already.
struct Picked: Identifiable {
    let id = UUID()
    let name: String
    let mime: String
    let data: Data
    /// Set when it is in Files already and does not need to be sent there.
    var fileId: String?
    var small: UIImage?

    var chosen: Chosen { Chosen(name: name, mime: mime, data: data, fileId: fileId) }

    static func photo(_ image: UIImage, name: String) -> Picked? {
        guard let data = image.jpegData(compressionQuality: 0.85) else { return nil }
        return Picked(name: name, mime: "image/jpeg", data: data, small: image.preparingThumbnail(of: Self.side(image)))
    }

    static func file(_ url: URL) throws -> Picked {
        let open = url.startAccessingSecurityScopedResource()
        defer { if open { url.stopAccessingSecurityScopedResource() } }
        let data = try Data(contentsOf: url)
        let type = UTType(filenameExtension: url.pathExtension)
        let image = type?.conforms(to: .image) == true ? UIImage(data: data) : nil
        return Picked(
            name: url.lastPathComponent, mime: type?.preferredMIMEType ?? "application/octet-stream", data: data,
            small: image?.preparingThumbnail(of: image.map(Self.side) ?? .zero))
    }

    private static func side(_ image: UIImage) -> CGSize {
        let most = max(image.size.width, image.size.height, 1)
        return CGSize(width: image.size.width * 180 / most, height: image.size.height * 180 / most)
    }
}

/// What goes with the words, in the box over them.
struct PickedRow: View {
    @Binding var picked: [Picked]

    var body: some View {
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                ForEach(picked) { one in
                    HStack(spacing: 8) {
                        if let small = one.small {
                            Image(uiImage: small).resizable().scaledToFill().frame(width: 52, height: 52)
                                .clipShape(RoundedRectangle(cornerRadius: 12))
                        } else {
                            Square(symbol: FileKind.symbol(name: one.name, kind: ""), size: 40)
                            Text(one.name).font(.footnote.weight(.medium)).lineLimit(1).frame(maxWidth: 140, alignment: .leading).padding(.trailing, 16)
                        }
                    }
                    .padding(6)
                    .overlay(alignment: .topTrailing) {
                        Button { picked.removeAll { $0.id == one.id } } label: {
                            Image(systemName: "xmark").font(.system(size: 9, weight: .bold)).foregroundStyle(Theme.actInk)
                                .frame(width: 20, height: 20).background(Theme.act, in: Circle())
                                .frame(width: 36, height: 36).contentShape(Rectangle())
                        }
                        .offset(x: 8, y: -8)
                        .accessibilityLabel("Take \(one.name) out")
                    }
                }
            }
            .padding(.horizontal, 10).padding(.top, 10)
        }
        .scrollIndicators(.hidden)
    }
}
