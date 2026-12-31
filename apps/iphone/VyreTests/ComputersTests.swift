import VyreKit
import XCTest
@testable import Vyre

@MainActor
final class ComputersTests: XCTestCase {
    private func machine(_ id: String, room: Int, online: Bool = true, draining: Bool = false) -> JSON {
        ["machineId": .string(id), "name": .string(id), "kind": id == "space" ? "space" : "computer", "online": .bool(online), "draining": .bool(draining), "room": ["score": .number(Double(room))]]
    }

    private func job(_ title: String, on id: String, minutes: Int = 5, shared: Bool = false) -> Job {
        var job = Job(["turnId": .string(title), "threadId": .string(title), "title": .string(title), "minutes": .number(Double(minutes))], on: id)
        job.moving = Moving([
            "private": .bool(!shared), "pinned": true, "effective": ["target": "device", "deviceId": "a"],
            "options": [
                ["target": "device", "deviceId": "a", "online": true], ["target": "device", "deviceId": "b", "online": true],
                ["target": "device", "deviceId": "off", "online": false], ["target": "space", "online": true],
            ],
        ])
        return job
    }

    func testAChatWithoutATitleSaysSo() {
        XCTAssertNil(Job(["threadId": "t", "title": "New chat"], on: "a").title)
        XCTAssertEqual(Job(["minutes": 3], on: "a").title, "Work of somebody else")
    }

    func testEachComputerSaysWhetherItCanTakeAJob() {
        let one = job("Video", on: "device:a")
        XCTAssertEqual(Computers.cannot(one, machine("device:a", room: 5)), "It is here now")
        XCTAssertEqual(Computers.cannot(one, machine("device:off", room: 90, online: false)), "Asleep")
        XCTAssertEqual(Computers.cannot(one, machine("space", room: 5)), "Not enough room")
        XCTAssertEqual(Computers.cannot(one, machine("space", room: 50, draining: true)), "No new work here")
        XCTAssertEqual(Computers.cannot(one, machine("device:other", room: 90)), "Can not take it")
        XCTAssertNil(Computers.cannot(one, machine("device:b", room: 60)))
    }

    func testTheAdviceNamesTheLongestJobAndTheEmptiestComputer() {
        let all = [machine("device:a", room: 9), machine("device:b", room: 45), machine("space", room: 70)]
        let advice = Computers.advice(all, [job("Short", on: "device:a", minutes: 3), job("Long", on: "device:a", minutes: 34), job("Shared", on: "device:a", minutes: 90, shared: true)])
        XCTAssertEqual(advice?.job.title, "Long")
        XCTAssertEqual(advice?.to["machineId"].text, "space")
        XCTAssertNil(Computers.advice([machine("device:a", room: 40), machine("space", room: 70)], [job("Long", on: "device:a")]), "nothing is full")
        XCTAssertNil(Computers.advice(all, [job("Shared", on: "device:a", shared: true)]), "shared work is not offered")
    }

    func testRoomInWords() {
        XCTAssertEqual(machine("a", room: 12).roomWords, "Almost full")
        XCTAssertEqual(machine("a", room: 41).roomWords, "Some room")
        XCTAssertEqual(machine("a", room: 69).roomWords, "Lots of room")
        XCTAssertEqual(machine("a", room: 69, online: false).roomWords, "Asleep")
    }
}
