import SwiftUI
import UIKit

/// The colours of the approved phone design (prototype/iphone/app.css and modern.css), light and dark.
enum Theme {
    static let floor = color(0xFBFBFC, 0x000000)
    static let card = color(0xFFFFFF, 0x17171A)
    static let soft = color(0xF0F0F2, 0x1F1F23)
    static let ink = color(0x0D0D0D, 0xF2F2F4)
    static let ink2 = color(0x5D5D5D, 0xB9B9C0)
    static let ink3 = color(0x737373, 0x8B8B93)
    static let act = color(0x0D0D0D, 0xFFFFFF)
    static let actInk = color(0xFFFFFF, 0x171717)
    static let amber = color(0xB86E00, 0xFFB545)
    /// A switch that is on.
    static let on = color(0x1F8A3B, 0x30A14E)

    static func color(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(uiColor: UIColor { traits in
            let hex = traits.userInterfaceStyle == .dark ? dark : light
            return UIColor(
                red: CGFloat((hex >> 16) & 0xFF) / 255, green: CGFloat((hex >> 8) & 0xFF) / 255,
                blue: CGFloat(hex & 0xFF) / 255, alpha: 1)
        })
    }
}

/// The times the server sends are milliseconds since 1970.
enum When {
    static func date(_ milliseconds: Double) -> Date { Date(timeIntervalSince1970: milliseconds / 1000) }

    static func time(_ date: Date) -> String { date.formatted(date: .omitted, time: .shortened) }

    static func day(_ date: Date, calendar: Calendar = .current) -> String {
        if calendar.isDateInToday(date) { return "Today" }
        if calendar.isDateInYesterday(date) { return "Yesterday" }
        return date.formatted(.dateTime.day().month(.wide))
    }

    /// How long something waits already: "now", "40 min", "3 h", "2 days".
    static func since(_ milliseconds: Double, now: Date = Date()) -> String {
        let minutes = Int(now.timeIntervalSince(date(milliseconds)) / 60)
        if minutes < 1 { return "now" }
        if minutes < 60 { return "\(minutes) min" }
        if minutes < 24 * 60 { return "\(minutes / 60) h" }
        return minutes < 48 * 60 ? "1 day" : "\(minutes / 1440) days"
    }

    /// The same as a time that has gone by: "just now", "40 min ago".
    static func ago(_ milliseconds: Double, now: Date = Date()) -> String {
        let words = since(milliseconds, now: now)
        return words == "now" ? "just now" : words + " ago"
    }

    /// A time to come: "at 18:40" today, "on 4 January" later.
    static func until(_ milliseconds: Double, calendar: Calendar = .current) -> String {
        let then = date(milliseconds)
        return calendar.isDateInToday(then) ? "at \(time(then))" : "on \(then.formatted(.dateTime.day().month(.wide)))"
    }

    /// For a row of the chat list: the time today, the day before that.
    static func short(_ date: Date, calendar: Calendar = .current) -> String {
        calendar.isDateInToday(date) ? time(date) : date.formatted(.dateTime.day().month(.abbreviated))
    }
}
