import Charts
import SwiftUI
import VyreKit

/// One computer: how busy it is and was, what it has left, its terminals and browsers, and what may be set.
struct ComputerPage: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let id: String
    @State private var answer: Answer
    @State private var terminals = Answer("terminal.list", ["limit": 100])
    @State private var browsers = Answer("computers.browser.profiles")
    @State private var me = Answer("identity.whoami")
    @State private var span = Span.day
    @State private var naming = false
    @State private var name = ""
    @State private var sending = false

    init(id: String) {
        self.id = id
        _answer = State(initialValue: Answer("machines.get", ["machineId": .string(id), "doctor": false]))
    }

    var body: some View {
        let machine = answer.known ? answer.json["machine"] : here.machines.json["machines"].list.first { $0["machineId"].text == id } ?? .null
        ScrollView {
            VStack(spacing: 14) {
                if machine == .null {
                    Calm(answer: answer, empty: "")
                } else {
                    VStack(spacing: 2) {
                        ComputerMark(machine, width: 136).padding(.bottom, 10).opacity(machine["online"].isTrue ? 1 : 0.5)
                        Text(verbatim: machine.machineName).font(.largeTitle.weight(.heavy)).multilineTextAlignment(.center).accessibilityAddTraits(.isHeader)
                        Text(verbatim: machine.machineKind + ", " + (machine.busy.map { "\($0)% busy" } ?? machine.asleepWords.lowercasedFirst))
                            .font(.subheadline).foregroundStyle(Theme.ink3)
                    }
                    ForEach(answer.json["alerts"].list, id: \.["alertId"].text) { alert in
                        Text(verbatim: [alert["title"].text, alert["detail"].text].filter { !$0.isEmpty }.joined(separator: ". "))
                            .font(.subheadline).foregroundStyle(Theme.amber).frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 22)
                    }
                    SpanPicker(span: $span)
                    BusyChart(points: answer.json["series"][span.rawValue].list, span: span, known: answer.known)
                    if machine["load"] != .null { Meters(machine: machine) }
                    screens(machine)
                    if mayChange(machine) { settings(machine) }
                }
            }
            .foregroundStyle(Theme.ink)
            .padding(.bottom, 30)
        }
        .background(Theme.floor.ignoresSafeArea())
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if mayChange(machine) {
                Button("Rename", systemImage: "pencil") {
                    name = machine.machineName
                    naming = true
                }
            }
        }
        .alert("What is it called?", isPresented: $naming) {
            TextField("Name", text: $name)
            Button("Save") { set(["nickname": name.trimmed.isEmpty ? .null : .string(name.trimmed)]) }
            Button("Cancel", role: .cancel) {}
        }
        .follows(here.session, answer, terminals, browsers, every: 8)
        .follows(here.session, me)
    }

    /// The server's own rule: a computer is its owner's, a server an admin's.
    private func mayChange(_ machine: JSON) -> Bool {
        if machine["mine"].isTrue { return true }
        return machine["kind"].text != "computer" && me.json["permissions"].list.contains("server.network")
    }

    /// Terminals in an agent's own workspace live on the server.
    private func isHere(_ terminal: JSON) -> Bool {
        guard terminal["state"].text != "exited" else { return false }
        return terminal["host"].text == "device" ? id == "device:" + terminal["deviceId"].text : id == "space"
    }

    @ViewBuilder private func screens(_ machine: JSON) -> some View {
        let open = terminals.json["terminals"].list.filter(isHere)
        let watched = id == "space" ? browsers.json["profiles"].list.filter { $0["running"].isTrue } : []
        if !open.isEmpty || !watched.isEmpty {
            RowBox {
                if let first = open.first {
                    Button { here.go(.terminal(first["terminalId"].text)) } label: { BoxRow(symbol: "terminal", name: "Terminal", value: "\(open.count) open") }.buttonStyle(RowPress())
                }
                if !open.isEmpty, !watched.isEmpty { BoxHair() }
                if !watched.isEmpty {
                    Button { here.go(.screens) } label: {
                        BoxRow(symbol: "eye", name: "Watch its screens", value: watched.count == 1 ? "1 browser" : "\(watched.count) browsers")
                    }
                    .buttonStyle(RowPress())
                }
            }
        }
    }

    private func settings(_ machine: JSON) -> some View {
        RowBox {
            Toggle(isOn: Binding(get: { machine["draining"].isTrue }, set: { set(["drain": .bool($0)]) })) {
                HStack(spacing: 16) {
                    Image(systemName: "moon").font(.system(size: 18)).foregroundStyle(Theme.ink2).frame(width: 24).accessibilityHidden(true)
                    Text("No new work here").font(.body.weight(.medium))
                }
            }
            .tint(Theme.on).padding(.horizontal, 18).frame(minHeight: 56)
            if let most = machine["limits"]["maxTurns"].number.map({ Int($0) }), most > 0 {
                BoxHair()
                Stepper(value: Binding(get: { most }, set: { set(["maxTurns": .number(Double($0))]) }), in: 1...32) {
                    HStack(spacing: 16) {
                        Image(systemName: "square.stack").font(.system(size: 18)).foregroundStyle(Theme.ink2).frame(width: 24).accessibilityHidden(true)
                        Text("Jobs at once").font(.body.weight(.medium))
                        Spacer(minLength: 0)
                        Text("\(most)").foregroundStyle(Theme.ink3)
                    }
                }
                .padding(.horizontal, 18).frame(minHeight: 56)
            }
            BoxHair()
            Button(action: clear) { BoxRow(symbol: "trash", name: "Clear old caches") { EmptyView() } }.buttonStyle(RowPress())
                .disabled(!machine["online"].isTrue)
        }
        .disabled(sending)
    }

    private func set(_ fields: [String: JSON]) {
        var input = fields
        input["machineId"] = .string(id)
        send("machines.set", .object(input)) { _ in }
    }

    private func clear() {
        send("machines.fix", ["machineId": .string(id), "fix": "clear_caches"]) { done in
            here.toast = Toast(words: done["detail"].text.isEmpty ? "Done" : done["detail"].text)
        }
    }

    private func send(_ capability: String, _ input: JSON, then: @escaping @MainActor (JSON) -> Void) {
        sending = true
        Task {
            defer { sending = false }
            do { then(try await here.session.ask(capability, input)) } catch { model.said = AppModel.words(error) }
            await here.session.lookAgain("machines.get", "machines.list")
        }
    }
}

extension String {
    var lowercasedFirst: String { prefix(1).lowercased() + dropFirst() }
}

/// The four stretches of time the server keeps numbers for.
enum Span: String, CaseIterable {
    case hour = "1h", day = "24h", week = "7d", month = "30d"

    var name: String {
        switch self {
        case .hour: "Now"
        case .day: "24 hours"
        case .week: "7 days"
        case .month: "30 days"
        }
    }

    var words: String {
        switch self {
        case .hour: "this hour"
        case .day: "in 24 hours"
        case .week: "in 7 days"
        case .month: "in 30 days"
        }
    }
}

private struct SpanPicker: View {
    @Binding var span: Span

    var body: some View {
        HStack(spacing: 22) {
            ForEach(Span.allCases, id: \.self) { one in
                Button(one.name) { span = one }
                    .buttonStyle(Quiet()).font(.subheadline.weight(one == span ? .bold : .medium)).opacity(one == span ? 1 : 0.7)
                    .accessibilityAddTraits(one == span ? .isSelected : [])
            }
        }
        .lineLimit(1).dynamicTypeSize(...DynamicTypeSize.xLarge)
        .padding(.horizontal, 16)
    }
}

/// How busy it was. Where the server has no number the line has a hole; where it was full the ground is amber.
private struct BusyChart: View {
    let points: [JSON]
    let span: Span
    let known: Bool
    @State private var finger: Date?

    struct Point: Identifiable {
        let at: Date
        let busy: Double
        /// Goes up behind each hole.
        let part: Int
        var id: Date { at }
    }

    static func read(_ points: [JSON]) -> [Point] {
        var part = 0
        return points.compactMap { one in
            guard let busy = [one["cpuPct"].number, one["memPct"].number].compactMap({ $0 }).max() else {
                part += 1
                return nil
            }
            return Point(at: When.date(one["t"].number ?? 0), busy: min(100, busy), part: part)
        }
    }

    /// "Full for 3 hours in 24 hours", from how many of the stretches were full.
    static func words(_ line: [Point], every seconds: Double, _ span: Span) -> String {
        let full = Double(line.filter { $0.busy > 85 }.count) * seconds
        if full == 0 { return "Never full \(span.words)" }
        let hours = full / 3600
        let long = hours < 1 ? "\(max(1, Int(full / 60))) minutes" : hours < 1.5 ? "1 hour" : hours < 48 ? "\(Int(hours.rounded())) hours" : "\(Int((hours / 24).rounded())) days"
        return "Full for \(long) \(span.words)"
    }

    var body: some View {
        let line = Self.read(points)
        let ends = [points.first, points.last].compactMap { $0?["t"].number.map(When.date) }
        VStack(alignment: .leading, spacing: 8) {
            if line.isEmpty || ends.count < 2 {
                Text(known ? "No numbers \(span.words)." : " ").font(.subheadline).foregroundStyle(Theme.ink3)
                    .frame(maxWidth: .infinity, minHeight: 170)
            } else {
                let picked = finger.flatMap { at in line.min { abs($0.at.timeIntervalSince(at)) < abs($1.at.timeIntervalSince(at)) } }
                Chart {
                    ForEach(line) { one in
                        if one.busy > 85 {
                            BarMark(x: .value("When", one.at), y: .value("Busy", one.busy), width: .fixed(max(2, 300 / CGFloat(points.count))))
                                .foregroundStyle(Theme.amber.opacity(0.3)).accessibilityHidden(true)
                        }
                        LineMark(x: .value("When", one.at), y: .value("Busy", one.busy), series: .value("Part", one.part))
                            .foregroundStyle(Theme.ink).lineStyle(StrokeStyle(lineWidth: 2.2, lineCap: .round, lineJoin: .round))
                    }
                    if let dot = picked ?? line.last {
                        PointMark(x: .value("When", dot.at), y: .value("Busy", dot.busy)).foregroundStyle(Theme.ink).symbolSize(60)
                    }
                }
                .chartYScale(domain: 0...100)
                .chartXScale(domain: ends[0]...ends[1])
                .chartYAxis {
                    AxisMarks(position: .trailing, values: [0, 50, 100]) { mark in
                        AxisGridLine().foregroundStyle(Theme.ink.opacity(0.1))
                        AxisValueLabel { Text(["Empty", "Half", "Full"][mark.index]).foregroundStyle(Theme.ink3) }
                    }
                }
                .chartXAxis {
                    AxisMarks(values: .automatic(desiredCount: 3)) { _ in
                        AxisValueLabel(format: span == .hour || span == .day ? .dateTime.hour().minute() : .dateTime.day().month(.abbreviated)).foregroundStyle(Theme.ink3)
                    }
                }
                .chartXSelection(value: $finger)
                .frame(height: 170)
                // the words of the axis have the room of the chart; the line below says it large
                .dynamicTypeSize(...DynamicTypeSize.xLarge)
                Text(picked.map { "\(Int($0.busy.rounded()))% busy, \(span == .hour || span == .day ? When.time($0.at) : $0.at.formatted(date: .abbreviated, time: .shortened))" }
                    ?? Self.words(line, every: ends[1].timeIntervalSince(ends[0]) / Double(max(1, points.count - 1)), span) + ".")
                    .font(.subheadline).foregroundStyle(Theme.ink3)
            }
        }
        .padding(.horizontal, 22)
    }
}

private struct Meters: View {
    let machine: JSON

    var body: some View {
        let load = machine["load"]
        RowBox {
            VStack(spacing: 0) {
                if let cpu = load["cpuPct"].number { row("Processor", cpu / 100, "\(Int(cpu.rounded()))%") }
                if let used = load["memUsedBytes"].number, let all = machine["memBytes"].number, all > 0 {
                    row("Memory", used / all, "\(Self.gb(used)) of \(Self.gb(all)) GB")
                }
                if let free = load["diskFreeBytes"].number, let all = machine["diskBytes"].number, all > 0 {
                    row("Disk", 1 - free / all, "\(Self.gb(free)) GB free")
                }
            }
            .padding(.vertical, 8)
        }
    }

    private static func gb(_ bytes: Double) -> String { Int((bytes / 1_073_741_824).rounded()).formatted() }

    private func row(_ name: String, _ part: Double, _ value: String) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 14) {
                Text(name).foregroundStyle(Theme.ink2).fixedSize().frame(minWidth: 84, alignment: .leading)
                Level(part: part, width: 100)
                Spacer(minLength: 0)
                Text(value).fontWeight(.semibold).fixedSize()
            }
            VStack(alignment: .leading, spacing: 6) {
                Text(name).foregroundStyle(Theme.ink2)
                Level(part: part)
                Text(value).fontWeight(.semibold)
            }
        }
        .font(.subheadline)
        .padding(.horizontal, 18).padding(.vertical, 10)
        .accessibilityElement(children: .combine)
    }
}
