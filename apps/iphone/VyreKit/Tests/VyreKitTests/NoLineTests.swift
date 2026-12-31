import Foundation
import Testing
@testable import VyreKit

/// The clock is a number in these tests. `watch` looks every tenth of a second, as somebody in front of the phone does.
@Suite struct NoLines {
  private func watch(_ line: NoLine, from: Double, to: Double) -> [NoLine.Trouble] {
    stride(from: from, through: to, by: 0.1).compactMap { line.trouble(at: $0) }
  }

  @Test func aReturnWithinASecondSaysNothing() {
    var line = NoLine()
    line.front(at: 100)
    #expect(watch(line, from: 100, to: 101).isEmpty)
    line.line(open: true, at: 101)
    #expect(watch(line, from: 101, to: 200).isEmpty)
  }

  @Test func aDropOfThreeSecondsSaysNothing() {
    var line = NoLine()
    line.front(at: 0)
    line.line(open: true, at: 1)
    line.line(open: false, at: 50)
    #expect(watch(line, from: 50, to: 53).isEmpty)
    line.line(open: true, at: 53)
    #expect(watch(line, from: 53, to: 80).isEmpty)
  }

  @Test func aDropOfTenSecondsIsSaidAfterSixAndGoesWithTheLine() {
    var line = NoLine()
    line.front(at: 0)
    line.line(open: true, at: 1)
    line.line(open: false, at: 50)
    line.call(answered: false)
    #expect(line.due == 56)
    #expect(watch(line, from: 50, to: 55.8).isEmpty)
    #expect(line.trouble(at: 56) == .noAnswer)
    // told again that it is closed: the time does not begin anew
    line.line(open: false, at: 57)
    #expect(line.trouble(at: 60) == .noAnswer)
    line.line(open: true, at: 60)
    #expect(line.trouble(at: 60) == nil)
  }

  @Test func withoutANetworkItSaysSo() {
    var line = NoLine()
    line.front(at: 0)
    line.network(false, at: 0)
    #expect(watch(line, from: 0, to: 5.8).isEmpty)
    #expect(line.trouble(at: 6) == .noNetwork)
    // the network is back and the line gets its six seconds
    line.network(true, at: 10)
    #expect(watch(line, from: 10, to: 15.8).isEmpty)
    #expect(line.trouble(at: 16) == .noAnswer)
  }

  @Test func twentyReturnsInARowSayNothing() {
    var line = NoLine()
    var said: [NoLine.Trouble] = []
    for turn in 0..<20 {
      let start = Double(turn) * 4
      line.front(at: start)
      said += watch(line, from: start, to: start + 1.9)
      line.line(open: true, at: start + 2)
      said += watch(line, from: start + 2, to: start + 2.9)
      line.back()
      line.line(open: false, at: start + 3)
      said += watch(line, from: start + 3, to: start + 3.9)
    }
    #expect(said.isEmpty)
  }

  @Test func whileCallsGetThroughItSaysNothing() {
    var line = NoLine()
    line.front(at: 0)
    line.call(answered: true)
    #expect(watch(line, from: 0, to: 60).isEmpty)
    line.call(answered: false)
    #expect(line.trouble(at: 60) == .noAnswer)
    // an answer from before the line fell says nothing about now
    line.call(answered: true)
    line.line(open: true, at: 61)
    line.line(open: false, at: 100)
    #expect(line.trouble(at: 107) == .noAnswer)
  }

  @Test func behindOtherAppsItSaysNothing() {
    var line = NoLine()
    line.front(at: 0)
    line.back()
    #expect(watch(line, from: 0, to: 30).isEmpty)
    #expect(line.due == nil)
  }
}
