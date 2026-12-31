import SwiftUI
import VyreKit

/// The next two weeks, day by day.
struct CalendarPage: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    @State private var events: Answer

    init() {
        // from the start of the day, so the question stays the same all day and what is kept can be shown
        let from = Calendar.current.startOfDay(for: Date()).timeIntervalSince1970 * 1000
        _events = State(initialValue: Answer(
            "calendar.list_events", ["from": .number(from), "to": .number(from + 14 * 86_400_000), "limit": 200]))
    }

    var body: some View {
        let all = events.json["events"].list.filter { $0["status"].text != "canceled" }.sorted { ($0["startsAt"].number ?? 0) < ($1["startsAt"].number ?? 0) }
        PlainPage(title: "Calendar") {
            if all.isEmpty { Calm(answer: events, empty: "Nothing in the next two weeks.") }
            ForEach(Self.days(all), id: \.0) { day, rows in
                Heading(day)
                ForEach(rows, id: \.["id"].text) { event in
                    if event != rows.first { Hair(from: 104) }
                    EventRow(event: event)
                }
            }
        }
        .follows(here.session, events)
    }

    static func days(_ events: [JSON], now: Date = Date()) -> [(String, [JSON])] {
        var days: [(String, [JSON])] = []
        for event in events {
            // something that began before today still goes on
            let at = max(When.date(event["startsAt"].number ?? 0), Calendar.current.startOfDay(for: now))
            let day = name(at, now)
            if days.last?.0 == day { days[days.count - 1].1.append(event) } else { days.append((day, [event])) }
        }
        return days
    }

    private static func name(_ day: Date, _ now: Date) -> String {
        if Calendar.current.isDate(day, inSameDayAs: now) { return "Today" }
        if Calendar.current.isDate(day, inSameDayAs: now.addingTimeInterval(86_400)) { return "Tomorrow" }
        return day.formatted(.dateTime.weekday(.wide).day().month(.wide))
    }
}

private struct EventRow: View {
    @Environment(\.openURL) private var openURL
    let event: JSON

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 14) {
            VStack(alignment: .leading, spacing: 2) {
                if event["allDay"].isTrue {
                    Text("All day").font(.subheadline.weight(.medium))
                } else {
                    Text(When.time(When.date(event["startsAt"].number ?? 0))).font(.subheadline.weight(.medium))
                    Text(When.time(When.date(event["endsAt"].number ?? 0))).font(.footnote).foregroundStyle(Theme.ink3)
                }
            }
            .frame(minWidth: 70, alignment: .leading)
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: event["title"].text).font(.body.weight(.semibold)).lineLimit(2)
                if let words = line.nonEmpty { Text(verbatim: words).font(.subheadline).foregroundStyle(Theme.ink3).lineLimit(2) }
            }
            Spacer(minLength: 0)
            if let link = URL(string: event["joinUrl"].text), link.scheme == "https" {
                Button("Join") { openURL(link) }.buttonStyle(Quiet()).fontWeight(.semibold)
            }
        }
        .foregroundStyle(Theme.ink)
        .padding(.horizontal, 20).padding(.vertical, 10)
        .accessibilityElement(children: .contain)
    }

    private var line: String {
        let who = event["attendees"].list.map { $0["name"].text.nonEmpty ?? $0["email"].text }.filter { !$0.isEmpty }
        let with = who.isEmpty ? "" : "With " + (who.count > 3 ? "\(who.count) people" : who.formatted(.list(type: .and)))
        return [with, event["location"].text].filter { !$0.isEmpty }.joined(separator: ", ")
    }
}
