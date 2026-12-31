import Observation
import SwiftUI
import VyreKit

/// One thing that runs on a computer now.
struct Job: Identifiable, Equatable {
    let id: String
    let agentId: String
    let threadId: String
    /// Nil for a chat that has no name yet.
    let title: String?
    let minutes: Int
    let waiting: Bool
    /// Where it runs.
    let machine: String
    /// Where it was sent, while its answer is still written on the old computer.
    var sentTo: String?
    var moving: Moving?
    /// How long it works. While it waits for a person nobody works, so there is no number.
    var lasted: String? { waiting ? nil : "\(max(1, minutes)) min" }
    var shownOn: String { sentTo ?? machine }

    init(_ work: JSON, on machine: String) {
        (agentId, threadId) = (work["agentId"].text, work["threadId"].text)
        // the chat is only named to somebody who may read it; a new one has no title before its first answer
        title = hasRealTitle(work["title"].text) ? work["title"].text : threadId.isEmpty ? "Work of somebody else" : nil
        id = work["turnId"].text.nonEmpty ?? "\(machine) \(work["kind"].text) \(work["title"].text) \(threadId)"
        (minutes, waiting, self.machine) = (work["minutes"].count, work["waiting"].isTrue, machine)
    }
}

/// The computers with what runs on each, kept right while somebody looks.
@MainActor @Observable
final class Computers {
    private var details: [String: Answer] = [:]
    private var places: [String: Answer] = [:]

    func job(_ all: [JSON]) -> [Job] {
        all.filter { $0["online"].isTrue }.flatMap { one -> [Job] in
            let id = one["machineId"].text
            return (details[id]?.json["work"].list ?? []).map { work in
                var job = Job(work, on: id)
                job.moving = places[job.threadId].flatMap { Moving($0.json) }
                if let moving = job.moving, moving.pinned, let next = moving.next, next != id, moving.offers(next) { job.sentTo = next }
                return job
            }
        }
    }

    func follow(_ machines: [JSON], _ session: Session) async {
        await withTaskGroup(of: Void.self) { group in
            for id in machines.map({ $0["machineId"].text }) {
                let answer = details[id] ?? Answer("machines.get", ["machineId": .string(id), "doctor": false])
                details[id] = answer
                group.addTask { await answer.follow(session) }
            }
            group.addTask {
                while !Task.isCancelled {
                    try? await Task.sleep(for: .seconds(6))
                    await session.lookAgain("machines.get", "machines.list")
                }
            }
        }
    }

    func followPlaces(_ threads: [String], _ session: Session) async {
        await withTaskGroup(of: Void.self) { group in
            for id in threads {
                let answer = places[id] ?? Answer("engine.placement.options", ["threadId": .string(id)])
                places[id] = answer
                group.addTask { await answer.follow(session) }
            }
        }
    }

    // MARK: - may it go there

    /// Why a job can not go to a computer, in the words of its card. Nil when there is room for it.
    static func cannot(_ job: Job, _ machine: JSON) -> String? {
        let id = machine["machineId"].text
        if id == job.shownOn { return "It is here now" }
        if !machine["online"].isTrue { return "Asleep" }
        if machine["draining"].isTrue { return "No new work here" }
        if job.moving?.offers(id) != true, id != job.machine { return "Can not take it" }
        return machine.isAlmostFull ? "Not enough room" : nil
    }

    /// The computer with the most room for a job.
    static func best(for job: Job, _ all: [JSON]) -> JSON? {
        all.filter { cannot(job, $0) == nil }.min { ($0.busy ?? 100) < ($1.busy ?? 100) }
    }

    /// A computer that is almost full, and what of it could go where.
    static func advice(_ all: [JSON], _ jobs: [Job]) -> (from: JSON, job: Job, to: JSON)? {
        for from in all.filter(\.isAlmostFull).sorted(by: { ($0.busy ?? 0) > ($1.busy ?? 0) }) {
            let here = jobs.filter { $0.shownOn == from["machineId"].text && $0.moving?.mayMove == true }.sorted { $0.minutes > $1.minutes }
            for job in here { if let to = best(for: job, all), (to.busy ?? 100) <= 60 { return (from, job, to) } }
        }
        return nil
    }
}

extension Here {
    /// Sends jobs to another computer from their next answer on, and says so with a way back.
    func move(_ jobs: [(job: Job, to: JSON)], _ model: AppModel) {
        Task {
            var done: [(Job, JSON)] = []
            for (job, to) in jobs {
                do {
                    try await session.ask("engine.placement.set", Moving.order(job.threadId, to: to["machineId"].text))
                    done.append((job, to))
                } catch { model.said = AppModel.words(error) }
            }
            await session.lookAgain("engine.placement.options")
            guard let to = done.first?.1 else { return }
            let names = Set(done.map { $0.1.machineName })
            let words = done.count == 1 ? "Goes on at \(to.machineName) after this answer"
                : names.count == 1 ? "\(done.count) jobs go on at \(to.machineName) after their answers" : "\(done.count) jobs go on elsewhere after their answers"
            toast = Toast(words: words) { [session] in
                Task {
                    for (job, _) in done {
                        guard let before = job.moving else { continue }
                        do { try await session.ask("engine.placement.set", before.undo(job.threadId)) } catch { model.said = AppModel.words(error) }
                    }
                    await session.lookAgain("engine.placement.options")
                }
            }
        }
    }
}
