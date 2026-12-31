import SwiftUI
import VyreKit

/// What can be done with one job, for a press instead of a hold.
struct JobSheet: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    @Environment(\.dismiss) private var dismiss
    let job: Job
    let all: [JSON]
    let computers: Computers
    @State private var moving = false

    var body: some View {
        let machine = all.first { $0["machineId"].text == job.shownOn }
        let server = all.first { $0["kind"].text == "space" }?.machineName ?? "the server"
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    HStack(spacing: 14) {
                        AgentFace(id: job.agentId, size: 46, state: job.waiting ? .needs : .working)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(verbatim: model.title(job)).font(.headline).lineLimit(2).accessibilityAddTraits(.isHeader)
                            Text(verbatim: "\(model.name(Party(kind: "agent", id: job.agentId))) on \(machine?.machineName ?? "a computer")\(job.waiting ? ", waits for you" : ", \(max(1, job.minutes)) min")")
                                .font(.subheadline).foregroundStyle(Theme.ink3)
                        }
                    }
                    .padding(.horizontal, 22).padding(.top, 24)
                    RowBox(raised: false) {
                        row("bubble.left", "Open the chat") { here.go(.chat(job.threadId)) }
                        if job.moving?.mayMove == true {
                            BoxHair()
                            Button { moving = true } label: { BoxRow(symbol: "arrow.left.arrow.right", name: "Move to another computer") }.buttonStyle(RowPress())
                        }
                        BoxHair()
                        row("stop", "Stop") { stop() }
                    }
                    if job.moving?.mayMove == false {
                        Text("Shared work stays on \(server), so it goes on when your computers sleep.")
                            .font(.footnote).foregroundStyle(Theme.ink3).padding(.horizontal, 22)
                    }
                }
                .foregroundStyle(Theme.ink).padding(.bottom, 20)
            }
            .background(Theme.card)
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(isPresented: $moving) { targets }
        }
        .presentationDetents([.medium, .large]).presentationDragIndicator(.visible).presentationBackground(Theme.card)
    }

    private var targets: some View {
        ScrollView { MoveTargets(job: job, all: all) { dismiss() } }
            .background(Theme.card)
            .navigationTitle("Move to").navigationBarTitleDisplayMode(.inline)
    }

    private func row(_ symbol: String, _ name: String, _ press: @escaping () -> Void) -> some View {
        Button {
            dismiss()
            press()
        } label: { BoxRow(symbol: symbol, name: name) { EmptyView() } }
            .buttonStyle(RowPress())
    }

    private func stop() {
        Task {
            do {
                try await here.session.ask("engine.stop", ["threadId": .string(job.threadId), "agentId": .string(job.agentId)])
                here.toast = Toast(words: "Stopped. What it did is in the chat.")
            } catch { model.said = AppModel.words(error) }
            await here.session.lookAgain("machines.get", "machines.list", "engine.now")
        }
    }
}

/// The computers a job can go to, with why one can not take it.
struct MoveTargets: View {
    @Environment(AppModel.self) private var model
    @Environment(Here.self) private var here
    let job: Job
    let all: [JSON]
    let close: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(all, id: \.["machineId"].text) { machine in
                let no = Computers.cannot(job, machine)
                if machine != all.first { Hair() }
                Button {
                    close()
                    here.move([(job, machine)], model)
                } label: {
                    Line(title: machine.machineName, note: no ?? machine.roomWords) { ComputerMark(machine, width: 42) } end: {
                        if no == nil, let busy = machine.busy { Text("\(busy)%").font(.subheadline).foregroundStyle(Theme.ink3) }
                    }
                }
                .buttonStyle(RowPress()).disabled(no != nil).opacity(no == nil ? 1 : 0.45)
            }
            Text("It finishes the answer it is on, then goes on there. Nothing is lost.")
                .font(.footnote).foregroundStyle(Theme.ink3).padding(.horizontal, 22).padding(.top, 12)
        }
    }
}
