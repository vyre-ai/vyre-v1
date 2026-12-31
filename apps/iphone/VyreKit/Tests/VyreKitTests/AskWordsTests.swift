import Testing
@testable import VyreKit

/// The same cases the computer's card follows (ui/src/v2/room/ask-title.ts).
@Suite struct AskWordsSaid {
  @Test func aWishIsAskedAsAQuestion() {
    #expect(AskWords.question("Juno wants to send the offer.") == "Let Juno send the offer?")
    #expect(AskWords.question("Send the note to the printer?") == "Send the note to the printer?")
  }

  @Test func theYesIsNamedByTheVerb() {
    #expect(AskWords.verb("Juno wants to send the offer") == "Send")
    #expect(AskWords.verb("Juno wants to do something") == nil)
    #expect(AskWords.verb("Juno wants to Send it") == nil)
    #expect(AskWords.verb("Juno wants to e2e it") == nil)
    #expect(AskWords.verb("Turn on tools?") == nil)
  }
}
