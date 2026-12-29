import SwiftUI

// The faces' colours. Body colours are the same in light and dark; the line tone and the marks follow the theme.

struct FaceRGB: Equatable, Sendable {
    let r: Int
    let g: Int
    let b: Int

    init(_ hex: UInt32) {
        r = Int((hex >> 16) & 0xFF)
        g = Int((hex >> 8) & 0xFF)
        b = Int(hex & 0xFF)
    }

    private init(r: Int, g: Int, b: Int) {
        self.r = r
        self.g = g
        self.b = b
    }

    var color: Color {
        Color(.sRGB, red: Double(r) / 255, green: Double(g) / 255, blue: Double(b) / 255)
    }

    private var luminance: Double {
        let v = [r, g, b].map { channel -> Double in
            let c = Double(channel) / 255
            return c <= 0.03928 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]
    }

    private func contrast(_ other: FaceRGB) -> Double {
        let x = luminance, y = other.luminance
        return (max(x, y) + 0.05) / (min(x, y) + 0.05)
    }

    private func mixed(with other: FaceRGB, _ t: Double) -> FaceRGB {
        func mix(_ a: Int, _ b: Int) -> Int { Int((Double(a) * (1 - t) + Double(b) * t).rounded()) }
        return FaceRGB(r: mix(r, other.r), g: mix(g, other.g), b: mix(b, other.b))
    }

    /// The first tone that reads at 3 to 1 on the surface, else the deep tone mixed until it does.
    static func line(_ c: FaceColour, on surface: FaceRGB, toward: FaceRGB) -> FaceRGB {
        for tone in [c.body, c.shade, c.deep] where tone.contrast(surface) >= 3 { return tone }
        var t = 0.1
        while t < 1 {
            let tone = c.deep.mixed(with: toward, t)
            if tone.contrast(surface) >= 3 { return tone }
            t += 0.1
        }
        return toward
    }
}

struct FaceColour: Sendable {
    let body: FaceRGB
    let shade: FaceRGB
    let deep: FaceRGB
    let ink: FaceRGB

    init(_ body: UInt32, _ shade: UInt32, _ deep: UInt32, ink: UInt32 = 0x2A201B) {
        self.body = FaceRGB(body)
        self.shade = FaceRGB(shade)
        self.deep = FaceRGB(deep)
        self.ink = FaceRGB(ink)
    }

    static let coral = FaceColour(0xEE6A6E, 0xDA5258, 0xA8363D)
    static let all: [String: FaceColour] = [
        "coral": coral,
        "tangerine": FaceColour(0xF98D2B, 0xE5761A, 0xAA520C),
        "honey": FaceColour(0xF3C552, 0xDFAC35, 0xA97B16),
        "peach": FaceColour(0xF8B993, 0xEC9E74, 0xBE6D47),
        "lime": FaceColour(0xB3D25A, 0x9BBC40, 0x66871F),
        "moss": FaceColour(0x86A866, 0x6F9150, 0x4B6833),
        "mint": FaceColour(0x74D3AC, 0x57BD94, 0x2E8A66),
        "lagoon": FaceColour(0x3EBBB5, 0x29A39E, 0x16736F),
        "rose": FaceColour(0xF390AC, 0xE37494, 0xB4496A),
        "berry": FaceColour(0xD9577E, 0xC24068, 0x8E2748),
        "cocoa": FaceColour(0xAE7A5E, 0x966248, 0x66402D, ink: 0x24170F),
        "stone": FaceColour(0x9EA39D, 0x878C86, 0x5C615B),
        "sky": FaceColour(0x78C6EC, 0x59B0DD, 0x2A7FB0),
    ]
}

/// The theme tokens a face reads, as the iPhone web design sets them (app.css and modern.css).
struct FaceTheme: Sendable {
    let amber: Color
    let green: Color
    let red: Color
    /// The rim around the state mark, the colour of the surface.
    let ring: Color
    let line: Color

    init(dark: Bool, colour: FaceColour) {
        amber = FaceRGB(dark ? 0xFFB545 : 0xB86E00).color
        green = FaceRGB(dark ? 0x4CB86B : 0x1F8A3E).color
        red = FaceRGB(dark ? 0xF0605A : 0xCF222E).color
        ring = FaceRGB(dark ? 0x161618 : 0xFFFFFF).color
        line = FaceRGB.line(
            colour,
            on: FaceRGB(dark ? 0x212121 : 0xFFFFFF),
            toward: FaceRGB(dark ? 0xFFFFFF : 0x000000)
        ).color
    }
}
