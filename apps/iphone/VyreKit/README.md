# VyreKit

Everything the iPhone app needs that is not a screen. No packages from others.

- `Accounts`, `Secrets`: sign in and out. The session token lies in the Keychain; on Linux a stand-in takes its place.
  A sign-out counts at once on the phone. When the server can not be reached it is written down and told later: call `Accounts.wake()` when the app opens and when the network comes back.
  `Account.id` holds the server's address and the person, so the same person on two servers is two sign-ins. Names from a server are never used as folder names as they come.
- `Session`: the one object the app talks to: the chat list, one chat (`Chat`), send, sign out.
- `LiveLine`, `Socket`: the live stream. It connects again by itself and catches up on what it missed.
- `Outbox`: messages wait here, on disk, until the server has them. One message keeps one id, so asking again never sends it twice.
- `SafeFile`: a file is either the old one or the new one after a crash, never half.

A message that something on the way refuses, or that fails 5 times over 2 minutes while the server itself answers, steps aside: the next ones go out, and the person sends it again or throws it away. When the server can not be asked at all, nothing steps aside.

A message that waited longer than a day is not sent until the person says so. A yes to an agent is always asked again when it is late.

Test, on Linux or a Mac, from this folder, about a minute: `swift test`. The tests start a real Vyre (`test/iphone-kit-server.ts` at the top of the repository, needs node) and kill it at bad moments.

`WebSocketOpener` and the Keychain part are only compiled on Apple systems, so the Linux tests do not reach them.
