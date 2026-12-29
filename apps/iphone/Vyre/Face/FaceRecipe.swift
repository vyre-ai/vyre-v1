import Foundation

// The names a face is made of, and how an id becomes a face.
// Port of faces.ts from the web app. The same id must give the same face on both.

struct FaceRecipe: Equatable, Sendable {
    let shape: String
    let colour: String
    let feature: String

    static let shapeNames = ["pebble", "drop", "square", "dome", "bean", "cloud", "wavy", "hex"]
    static let colourNames = ["coral", "tangerine", "honey", "peach", "lime", "moss", "mint", "lagoon", "rose", "berry", "cocoa", "stone", "sky"]
    static let featureNames = ["antenna", "ears", "horns", "sprout", "glasses", "monocle", "headphones", "cap", "cheeks", "freckles"]
    /// Cocoa stays out of the made faces.
    static let madeColours = colourNames.filter { $0 != "cocoa" }

    /// The faces with a fixed look.
    static let cast: [String: FaceRecipe] = [
        "h1": FaceRecipe(shape: "pebble", colour: "peach", feature: "cheeks"),
        "h2": FaceRecipe(shape: "bean", colour: "lime", feature: "horns"),
        "h3": FaceRecipe(shape: "cloud", colour: "rose", feature: "ears"),
        "assistant": FaceRecipe(shape: "dome", colour: "sky", feature: "cheeks"),
    ]

    init(shape: String, colour: String, feature: String) {
        self.shape = shape
        self.colour = colour
        self.feature = feature
    }

    /// `f.<shape>.<colour>.<feature>` is read as written, any other id by hash.
    init(id: String) {
        let key = Self.webLowercased(id)
        let parts = key.unicodeScalars
            .split(separator: ".", omittingEmptySubsequences: false)
            .map { String($0) }
        if parts.count >= 4, parts[0] == "f", Self.shapeNames.contains(parts[1]),
           Self.colourNames.contains(parts[2]), Self.featureNames.contains(parts[3]) {
            self.init(shape: parts[1], colour: parts[2], feature: parts[3])
        } else if let known = Self.cast[key] {
            self = known
        } else if key == "constructor" || key == "__proto__" {
            // On the web these two hit built-in object keys and draw a plain coral pebble.
            self.init(shape: "pebble", colour: "coral", feature: "")
        } else {
            let h = Int(Self.hash(key))
            self.init(
                shape: Self.shapeNames[h % Self.shapeNames.count],
                colour: Self.madeColours[(h >> 3) % Self.madeColours.count],
                feature: Self.featureNames[(h >> 7) % Self.featureNames.count]
            )
        }
    }

    /// FNV-1a as the web does it: one step per character, using its first UTF-16 unit.
    static func hash(_ text: String) -> UInt32 {
        var h: UInt32 = 2_166_136_261
        for scalar in text.unicodeScalars {
            if let unit = scalar.utf16.first { h ^= UInt32(unit) }
            h = h &* 16_777_619
        }
        return h
    }

    /// JavaScript's toLowerCase. Swift's own differs for a Greek capital sigma at the end of a word.
    static func webLowercased(_ text: String) -> String {
        let scalars = Array(text.unicodeScalars)
        var out = ""
        for (i, scalar) in scalars.enumerated() {
            if scalar == "\u{03A3}" {
                let before = scalars[..<i].reversed().first { !$0.properties.isCaseIgnorable }
                let after = scalars[(i + 1)...].first { !$0.properties.isCaseIgnorable }
                let final = before?.properties.isCased == true && after?.properties.isCased != true
                out += final ? "\u{03C2}" : "\u{03C3}"
            } else {
                out += scalar.properties.lowercaseMapping
            }
        }
        return out
    }
}
