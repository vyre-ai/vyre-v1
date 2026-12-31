import ImageIO
import SwiftUI
import UIKit

enum Pictures {
    /// Read at the size it is shown in: a whole photo would fill the memory of a long chat.
    static func read(_ url: URL, longest: Int) async -> UIImage? {
        await Task.detached {
            guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
            let want: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceShouldCacheImmediately: true, kCGImageSourceThumbnailMaxPixelSize: longest,
            ]
            return CGImageSourceCreateThumbnailAtIndex(source, 0, want as CFDictionary).map { UIImage(cgImage: $0) }
        }.value
    }

    /// The kinds this app draws itself. The system's look into a file takes seconds to come up.
    static func draws(_ url: URL) -> Bool { ["png", "jpg", "jpeg", "heic", "webp", "tiff", "bmp"].contains(url.pathExtension.lowercased()) }
}

/// One picture over the whole page. Two fingers or a double press make it larger.
struct PictureView: UIViewRepresentable {
    let picture: UIImage
    let name: String

    func makeUIView(context _: Context) -> Zoom {
        let view = Zoom()
        view.show(picture, name)
        return view
    }

    func updateUIView(_ view: Zoom, context _: Context) { view.show(picture, name) }

    final class Zoom: UIScrollView, UIScrollViewDelegate {
        private let image = UIImageView()
        private var laidOut = CGSize.zero

        init() {
            super.init(frame: .zero)
            delegate = self
            (minimumZoomScale, maximumZoomScale) = (1, 6)
            (showsVerticalScrollIndicator, showsHorizontalScrollIndicator) = (false, false)
            contentInsetAdjustmentBehavior = .never
            image.contentMode = .scaleAspectFit
            image.isAccessibilityElement = true
            image.accessibilityTraits = .image
            addSubview(image)
            let twice = UITapGestureRecognizer(target: self, action: #selector(larger))
            twice.numberOfTapsRequired = 2
            addGestureRecognizer(twice)
        }

        @available(*, unavailable) required init?(coder _: NSCoder) { fatalError("not used") }

        func show(_ picture: UIImage, _ name: String) {
            image.image = picture
            image.accessibilityLabel = name
        }

        override func layoutSubviews() {
            super.layoutSubviews()
            guard laidOut != bounds.size else { return }
            laidOut = bounds.size
            zoomScale = 1
            image.frame = bounds
            contentSize = bounds.size
        }

        func viewForZooming(in _: UIScrollView) -> UIView? { image }

        @objc private func larger(_ press: UITapGestureRecognizer) {
            guard zoomScale == 1 else { return setZoomScale(1, animated: true) }
            let at = press.location(in: image)
            zoom(to: CGRect(x: at.x - bounds.width / 6, y: at.y - bounds.height / 6, width: bounds.width / 3, height: bounds.height / 3), animated: true)
        }
    }
}
