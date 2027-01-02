import SwiftUI
import VyreKit

/// When things were said: a line in the middle of the chat, and the time of one message behind a pull to the left.
enum Times {
    /// So long a silence, and the time is said again.
    static let gap: TimeInterval = 60 * 60

    /// "Today", "Yesterday", else the date: "Tue 29 Dec". Another year is said too.
    static func day(_ date: Date, now: Date = Date(), calendar: Calendar = .current) -> String {
        let back = calendar.dateComponents([.day], from: calendar.startOfDay(for: date), to: calendar.startOfDay(for: now)).day
        if back == 0 { return "Today" }
        if back == 1 { return "Yesterday" }
        let words = Date.FormatStyle.dateTime.weekday(.abbreviated).day().month(.abbreviated)
        return date.formatted(calendar.isDate(date, equalTo: now, toGranularity: .year) ? words : words.year())
    }

    /// The line over a message: when it is the first of its day, or comes after a long silence.
    static func line(_ date: Date, after last: Date?, now: Date = Date(), calendar: Calendar = .current) -> String? {
        if let last, calendar.isDate(date, inSameDayAs: last), date.timeIntervalSince(last) < gap { return nil }
        return "\(day(date, now: now, calendar: calendar)) \(When.time(date))"
    }
}

/// How far the chat is pulled to the left. All messages move together.
@MainActor @Observable final class TimePull {
    static let most: CGFloat = 84
    private(set) var by: CGFloat = 0

    func pull(_ far: CGFloat) { by = max(0, min(-far, Self.most)) }
    func release() { withAnimation(.spring(duration: 0.3)) { by = 0 } }
}

/// The time of a message, past the right edge until the chat is pulled.
struct TimeBehind: ViewModifier {
    let at: Date?
    let pull: TimePull
    private static let width: CGFloat = 66
    /// The chat keeps this much free at its sides.
    static let edge: CGFloat = 18

    func body(content: Content) -> some View {
        content
            .overlay(alignment: .topTrailing) {
                if let at {
                    Text(When.time(at)).font(.footnote).monospacedDigit().foregroundStyle(Theme.ink3)
                        .lineLimit(1).minimumScaleFactor(0.6)
                        .frame(width: Self.width, alignment: .trailing)
                        .padding(.top, 4)
                        .offset(x: Self.width + Self.edge)
                        .opacity(pull.by > 0 ? 1 : 0)
                        // it is said with the name, and stands over the actions of a long press
                        .accessibilityHidden(true)
                }
            }
            .offset(x: -pull.by)
    }
}

/// The date of the top message in view. It shows while a finger scrolls, and a little after.
@MainActor @Observable final class HeldDate {
    private(set) var date: Date?
    private(set) var shown = false
    @ObservationIgnored private var seen: [String: Date] = [:]
    @ObservationIgnored private var away: Task<Void, Never>?

    func see(_ id: String, _ at: Date, _ there: Bool) {
        seen[id] = there ? at : nil
        if shown { read() }
    }

    func moves(_ on: Bool) {
        away?.cancel()
        if on {
            read()
            if !shown, date != nil { withAnimation(.easeOut(duration: 0.15)) { shown = true } }
        } else {
            away = Task {
                try? await Task.sleep(for: .seconds(1.5))
                guard !Task.isCancelled else { return }
                hide()
            }
        }
    }

    func hide() {
        away?.cancel()
        withAnimation(.easeOut(duration: 0.3)) { shown = false }
    }

    private func read() {
        guard let top = seen.values.min(), top != date else { return }
        date = top
    }
}

/// The held date at the top of the chat. A press opens a calendar.
struct HeldDateButton: View {
    let held: HeldDate
    /// Older messages are read back for a picked day.
    let going: Bool
    let press: () -> Void

    var body: some View {
        ZStack {
            if going {
                ProgressView().padding(.horizontal, 14).padding(.vertical, 7).glass(Capsule())
                    .accessibilityLabel("Going to that day").transition(.opacity)
            } else if held.shown, let date = held.date {
                Button(action: press) {
                    Text(Times.day(date)).font(.footnote.weight(.medium)).foregroundStyle(Theme.ink2)
                        .padding(.horizontal, 14).padding(.vertical, 7)
                        .glass(Capsule(), press: true)
                        // larger to a finger than to the eye
                        .frame(minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityHint("Goes to a day")
                .transition(.opacity)
            }
        }
        .animation(.easeOut(duration: 0.2), value: going)
    }
}

/// Pick a day, and the chat goes there.
struct DayPicker: View {
    @Environment(\.dismiss) private var dismiss
    @State var day: Date
    let go: (Date) -> Void

    var body: some View {
        NavigationStack {
            DatePicker("Day", selection: $day, in: ...Date(), displayedComponents: .date)
                .datePickerStyle(.graphical).labelsHidden().tint(Theme.amber)
                .padding(.horizontal, 16)
                .frame(maxHeight: .infinity, alignment: .top)
                .navigationTitle("Go to a day").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                    ToolbarItem(placement: .confirmationAction) {
                        Button("Go") {
                            go(day)
                            dismiss()
                        }
                    }
                }
        }
        .presentationDetents([.height(480)])
    }
}
