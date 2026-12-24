import Testing
@testable import VyreKit

@Suite struct ServerAddressTests {
  @Test(arguments: ["acme.vyre.run", " https://Acme.vyre.run/ ", "https://acme.vyre.run/chats/1?x=2#y"])
  func theSameServerHoweverItIsTyped(_ typed: String) {
    #expect(ServerAddress(typed)?.url.absoluteString == "https://acme.vyre.run")
  }

  @Test(arguments: ["", "  ", "two words", "http://acme.vyre.run", "ftp://acme.vyre.run", "https://me:secret@acme.vyre.run", "https://"])
  func whatIsNotASafeAddressIsRefused(_ typed: String) {
    #expect(ServerAddress(typed) == nil)
  }

  @Test func thisMachineMayGoWithoutEncryption() {
    #expect(ServerAddress("http://127.0.0.1:4000/x")?.url.absoluteString == "http://127.0.0.1:4000")
  }
}
