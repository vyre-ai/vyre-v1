import SwiftUI
import VyreKit

struct SettingsPage: View {
    @Environment(Here.self) private var here
    @State private var rules = Answer("notifications.rules.get")
    @State private var defaults = Answer("engine.defaults.get")
    @State private var models = Answer("engine.models.list")
    @State private var devices = Answer("devices.mine")
    @State private var size = 0

    var body: some View {
        PlainPage(title: "Settings") {
            VStack(spacing: 18) {
                RowBox {
                    row("bell", "Notifications", "", .notifications)
                    BoxHair()
                    FaceRow()
                    BoxHair()
                    row("mic", "Voice", Dictation.languageName, .voice)
                }
                RowBox { row("sparkle", "Model for new chats", model, .model) }
                RowBox {
                    row("iphone", "On this iPhone", FileKind.size(size), .phone)
                    BoxHair()
                    row("macbook.and.iphone", "Signed-in devices", devices.known ? "\(DevicesPage.open(devices.json).count)" : "", .devices)
                }
            }
            .padding(.top, 10)
        }
        .follows(here.session, defaults, models, devices)
        .task { size = await here.session.keptSize() }
    }

    private var model: String { ModelPage.name(defaults.json, models.json) }

    private func row(_ symbol: String, _ name: String, _ value: String, _ page: YouPage) -> some View {
        Button { here.go(.page(page)) } label: { BoxRow(symbol: symbol, name: name, value: value) }.buttonStyle(RowPress())
    }
}

private struct FaceRow: View {
    @Environment(AppModel.self) private var model
    @State private var lock = Lock.one

    var body: some View {
        Toggle(isOn: Binding(get: { lock.on }, set: { next in Task { if let words = await lock.set(next) { model.said = words } } })) {
            HStack(spacing: 16) {
                Image(systemName: "lock").font(.system(size: 18)).foregroundStyle(Theme.ink2).frame(width: 24).accessibilityHidden(true)
                Text("Open with \(Lock.name)").font(.body.weight(.medium)).foregroundStyle(Theme.ink)
            }
        }
        .tint(Theme.on)
        .padding(.horizontal, 18).frame(minHeight: 56)
    }
}

/// When Vyre may disturb, and the letter it sends when a question waits long.
struct NotificationsPage: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    @State private var rules = Answer("notifications.rules.get")
    @State private var saving = false

    var body: some View {
        let now = rules.json["rules"]
        let hours = now["workingHours"]
        PlainPage(title: "Notifications") {
            if rules.known {
                VStack(spacing: 18) {
                    RowBox {
                        Toggle("Only in working hours", isOn: Binding(
                            get: { !hours["from"].text.isEmpty },
                            set: { on in
                                set("workingHours", on ? ["days": [1, 2, 3, 4, 5], "from": "09:00", "to": "18:00", "tz": .string(TimeZone.current.identifier)] : .null)
                            }))
                            .font(.body.weight(.medium)).tint(Theme.on).padding(.horizontal, 18).frame(minHeight: 56)
                        if !hours["from"].text.isEmpty {
                            Divider().padding(.leading, 18)
                            time("From", hours, "from")
                            Divider().padding(.leading, 18)
                            time("To", hours, "to")
                        }
                    }
                    RowBox {
                        Toggle(isOn: Binding(get: { now["emailBackstop"].isTrue }, set: { set("emailBackstop", .bool($0)) })) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Send me a mail").font(.body.weight(.medium))
                                Text("Once, when a question waits for 4 hours").font(.subheadline).foregroundStyle(Theme.ink3)
                            }
                        }
                        .tint(Theme.on).padding(.horizontal, 18).padding(.vertical, 8).frame(minHeight: 56)
                    }
                }
                .foregroundStyle(Theme.ink).disabled(saving).padding(.top, 10)
            } else {
                Calm(answer: rules, empty: "")
            }
        }
        .follows(here.session, rules)
    }

    private func time(_ name: String, _ hours: JSON, _ key: String) -> some View {
        let parts = hours[key].text.split(separator: ":").compactMap { Int($0) }
        let at = Calendar.current.date(bySettingHour: parts.first ?? 9, minute: parts.last ?? 0, second: 0, of: Date()) ?? Date()
        return DatePicker(name, selection: Binding(get: { at }, set: { next in
            var fields: [String: JSON?] = ["days": hours["days"], "from": hours["from"], "to": hours["to"], "tz": hours["tz"]]
            let clock = Calendar.current.dateComponents([.hour, .minute], from: next)
            fields[key] = .string(String(format: "%02d:%02d", clock.hour ?? 9, clock.minute ?? 0))
            set("workingHours", JSON.fields(fields))
        }), displayedComponents: .hourAndMinute)
            .font(.body.weight(.medium)).padding(.horizontal, 18).frame(minHeight: 56)
    }

    private func set(_ key: String, _ value: JSON) {
        saving = true
        Task {
            defer { saving = false }
            do { try await here.session.ask("notifications.rules.set", .object([key: value])) } catch { model.said = AppModel.words(error) }
            await here.session.lookAgain("notifications.rules.get")
        }
    }
}

struct ModelPage: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    @State private var defaults = Answer("engine.defaults.get")
    @State private var models = Answer("engine.models.list")
    @State private var saving = false

    var body: some View {
        let all = models.json["models"].list
        PlainPage(title: "Model for new chats") {
            if all.isEmpty { Calm(answer: models, empty: "No AI account is connected.") }
            ForEach(Array(all.enumerated()), id: \.offset) { _, one in
                if one != all.first { Hair() }
                PickRow(
                    title: one["title"].text, note: one["allowed"].isTrue ? "" : Self.why(one["reason"].text), on: Self.isPicked(one, defaults.json)
                ) { Square(symbol: "sparkle") } press: { pick(one) }
                    .disabled(!one["allowed"].isTrue || saving).opacity(one["allowed"].isTrue ? 1 : 0.45)
            }
        }
        .follows(here.session, defaults, models)
    }

    static func isPicked(_ one: JSON, _ defaults: JSON) -> Bool {
        guard let picked = defaults["model"].text.nonEmpty else { return one["isDefault"].isTrue }
        return one["model"].text == picked || one["alias"].text == picked
    }

    static func name(_ defaults: JSON, _ models: JSON) -> String { models["models"].list.first { isPicked($0, defaults) }?["title"].text ?? defaults["model"].text }

    static func why(_ reason: String) -> String {
        switch reason {
        case "usage_limit": "Its account is used up for now"
        case "not_connected": "Its account is not connected"
        case "checking", "not_checked", "slow": "Being checked"
        default: "Not allowed in this Space"
        }
    }

    private func pick(_ one: JSON) {
        saving = true
        Task {
            defer { saving = false }
            do {
                try await here.session.ask("engine.defaults.set", ["provider": one["provider"], "model": one["model"]])
            } catch { model.said = AppModel.words(error) }
            await here.session.lookAgain("engine.defaults.get")
        }
    }
}

/// The language the microphone writes in. Kept on this phone only.
struct VoicePage: View {
    @State private var picked = Dictation.language

    var body: some View {
        PlainPage(title: "Voice") {
            Text("The language you speak into the box.").font(.subheadline).foregroundStyle(Theme.ink3).padding(.horizontal, 22).padding(.bottom, 6)
            LazyVStack(spacing: 0) {
                row("As this iPhone", nil)
                ForEach(Dictation.languages, id: \.self) { row(Dictation.name(of: $0), $0) }
            }
        }
    }

    private func row(_ name: String, _ id: String?) -> some View {
        Button {
            picked = id
            Dictation.language = id
        } label: {
            HStack {
                Text(verbatim: name)
                Spacer()
                Image(systemName: "checkmark").fontWeight(.semibold).opacity(picked == id ? 1 : 0)
            }
            .foregroundStyle(Theme.ink).padding(.horizontal, 22).frame(minHeight: 48)
        }
        .buttonStyle(RowPress())
        .accessibilityAddTraits(picked == id ? .isSelected : [])
    }
}

/// What the phone keeps, and a way to throw it away.
struct PhonePage: View {
    @Environment(Here.self) private var here
    @State private var size: Int?

    var body: some View {
        PlainPage(title: "On this iPhone") {
            VStack(alignment: .leading, spacing: 16) {
                Text(size.map(FileKind.size) ?? " ").font(.title.bold()).foregroundStyle(Theme.ink)
                Text("Your chats and the files you opened are kept here, so Vyre opens at once and without a network. All of it goes when you sign out.")
                    .font(.subheadline).foregroundStyle(Theme.ink3)
                Button("Remove it now") {
                    Task {
                        await here.session.forget()
                        size = await here.session.keptSize()
                    }
                }
                .buttonStyle(Wide(go: false))
                Text("Messages that were not sent yet stay.").font(.footnote).foregroundStyle(Theme.ink3)
            }
            .padding(.horizontal, 22).padding(.top, 8)
        }
        .task { size = await here.session.keptSize() }
    }
}

struct DevicesPage: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    @State private var devices = Answer("devices.mine")
    @State private var ending: JSON?

    var body: some View {
        let all = Self.open(devices.json)
        PlainPage(title: "Signed-in devices") {
            if all.isEmpty { Calm(answer: devices, empty: "Only this iPhone.") }
            ForEach(all, id: \.["id"].text) { one in
                let this = one["id"].text == here.account.deviceId
                if one != all.first { Hair() }
                Line(title: one["name"].text, note: this ? "This iPhone" : one["lastSeenAt"].number.map { "Last here \(When.ago($0))" } ?? "") {
                    Square(symbol: Self.symbol(one["class"].text))
                } end: {
                    if !this { Button("Sign out") { ending = one }.buttonStyle(Quiet()).font(.subheadline.weight(.medium)) }
                }
                .accessibilityElement(children: .contain)
            }
        }
        .confirmationDialog(
            "Sign out \(ending?["name"].text ?? "")?", isPresented: Binding(get: { ending != nil }, set: { if !$0 { ending = nil } }), titleVisibility: .visible
        ) {
            Button("Sign out", role: .destructive) { if let ending { end(ending["id"].text) } }
        } message: { Text("What Vyre keeps on it is removed.") }
        .follows(here.session, devices)
    }

    static func open(_ found: JSON) -> [JSON] {
        found["devices"].list.filter { $0["revokedAt"].number == nil }.sorted { ($0["lastSeenAt"].number ?? 0) > ($1["lastSeenAt"].number ?? 0) }
    }

    private static func symbol(_ kind: String) -> String {
        switch kind {
        case "phone": "iphone"
        case "web", "extension": "globe"
        default: "laptopcomputer"
        }
    }

    private func end(_ id: String) {
        Task {
            do { try await here.session.ask("devices.revoke", ["deviceId": .string(id)]) } catch { model.said = AppModel.words(error) }
            await here.session.lookAgain("devices.mine")
        }
    }
}
