import PhotosUI
import SwiftUI
import UniformTypeIdentifiers
import VyreKit

/// The plus beside the box: camera, photos and files.
struct AttachButton: View {
    @Binding var picked: [Picked]
    @State private var photos = false
    @State private var files = false
    @State private var camera = false
    @State private var chosen: [PhotosPickerItem] = []
    @State private var trouble: String?

    var body: some View {
        Menu {
            if UIImagePickerController.isSourceTypeAvailable(.camera) {
                Button("Camera", systemImage: "camera") { camera = true }
            }
            Button("Photos", systemImage: "photo.on.rectangle") { photos = true }
            Button("Files", systemImage: "folder") { files = true }
        } label: {
            Image(systemName: "plus").font(.system(size: 18, weight: .medium)).foregroundStyle(Theme.ink)
                .frame(width: 44, height: 44).contentShape(Circle())
        }
        .glass(Circle(), press: true)
        .accessibilityLabel("Add a photo or a file")
        .photosPicker(isPresented: $photos, selection: $chosen, maxSelectionCount: 10, matching: .any(of: [.images, .videos]))
        .onChange(of: chosen) { _, items in
            guard !items.isEmpty else { return }
            chosen = []
            Task { for item in items { await add(item) } }
        }
        .fileImporter(isPresented: $files, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            guard case .success(let urls) = result else { return }
            for url in urls { take { try Picked.file(url) } }
        }
        .fullScreenCover(isPresented: $camera) {
            Camera { image in
                camera = false
                if let image, let one = Picked.photo(image, name: "Photo \(When.time(Date())).jpg".replacingOccurrences(of: ":", with: ".")) { take { one } }
            }
            .ignoresSafeArea()
        }
        .alert(trouble ?? "", isPresented: Binding(get: { trouble != nil }, set: { if !$0 { trouble = nil } })) {}
    }

    private func add(_ item: PhotosPickerItem) async {
        guard let data = try? await item.loadTransferable(type: Data.self) else {
            trouble = "That photo could not be read."
            return
        }
        let type = item.supportedContentTypes.first ?? .jpeg
        let name = "Photo \(picked.count + 1).\(type.preferredFilenameExtension ?? "jpg")"
        // the phone's own photo kind is not one every computer can open
        if type.conforms(to: .heic) || type.conforms(to: .heif), let image = UIImage(data: data), let one = Picked.photo(image, name: "Photo \(picked.count + 1).jpg") {
            take { one }
        } else {
            let small = type.conforms(to: .image) ? UIImage(data: data) : nil
            take { Picked(name: name, mime: type.preferredMIMEType ?? "image/jpeg", data: data, small: small?.preparingThumbnail(of: CGSize(width: 180, height: 180))) }
        }
    }

    private func take(_ make: () throws -> Picked) {
        do {
            let one = try make()
            guard one.data.count <= Chosen.most else {
                trouble = "\(one.name) is larger than 25 MB. Your Vyre does not take that in a chat."
                return
            }
            picked.append(one)
        } catch {
            trouble = "That file could not be read."
        }
    }
}

/// The system's camera. It gives one photo back, or nothing.
private struct Camera: UIViewControllerRepresentable {
    let done: (UIImage?) -> Void

    func makeCoordinator() -> Hand { Hand(done: done) }

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let camera = UIImagePickerController()
        camera.sourceType = .camera
        camera.delegate = context.coordinator
        return camera
    }

    func updateUIViewController(_: UIImagePickerController, context _: Context) {}

    final class Hand: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        let done: (UIImage?) -> Void
        init(done: @escaping (UIImage?) -> Void) { self.done = done }
        func imagePickerController(_: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            done(info[.originalImage] as? UIImage)
        }
        func imagePickerControllerDidCancel(_: UIImagePickerController) { done(nil) }
    }
}
