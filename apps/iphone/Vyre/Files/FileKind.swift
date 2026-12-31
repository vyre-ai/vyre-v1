import Foundation
import VyreKit

/// What a file looks like in a row.
enum FileKind {
    static func symbol(name: String, kind: String) -> String {
        switch kind {
        case "image": return "photo"
        case "video": return "play.rectangle"
        case "audio": return "waveform"
        case "spreadsheet": return "tablecells"
        case "presentation": return "rectangle.on.rectangle"
        case "code": return "chevron.left.forwardslash.chevron.right"
        case "archive": return "doc.zipper"
        case "pdf", "document": return "doc.richtext"
        case "text", "markdown": return "doc.text"
        default: break
        }
        switch (name as NSString).pathExtension.lowercased() {
        case "png", "jpg", "jpeg", "heic", "gif", "webp": return "photo"
        case "mp4", "mov", "m4v": return "play.rectangle"
        case "mp3", "wav", "m4a": return "waveform"
        case "csv", "xlsx", "xls": return "tablecells"
        case "pdf", "doc", "docx": return "doc.richtext"
        case "md", "txt": return "doc.text"
        default: return "doc"
        }
    }

    /// The kind as a person says it. Empty where that would say nothing.
    static func word(_ kind: String) -> String {
        switch kind {
        case "image": "Picture"
        case "video": "Video"
        case "audio": "Sound"
        case "pdf": "PDF"
        case "document": "Document"
        case "spreadsheet": "Sheet"
        case "presentation": "Slides"
        case "text", "markdown": "Text"
        case "code": "Code"
        case "archive": "Archive"
        default: ""
        }
    }

    static func size(_ bytes: Int) -> String { ByteCountFormatStyle(style: .file).format(Int64(bytes)) }
}
