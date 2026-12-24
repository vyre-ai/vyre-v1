# The push service

Sends notifications to the Vyre iPhone app. It alone holds Apple's push key. The design is `team/v1/DESIGN-IPHONE-NOTIFICATIONS.md`.

It is not deployed and nothing calls it yet. Still to build: the sender in the Vyre server, and the app's part.

All calls are `POST` with JSON.

| Path | Who | Body |
|---|---|---|
| `/v1/ticket` | the phone | `{ token, env: "production" \| "sandbox", server }` gives `{ ticket }`. `server` is that server's Ed25519 public key, base64url. |
| `/v1/send` | the server | `{ message, signature }`. `message` is the text of `{ ticket, at, nonce, packet?, kind?, collapse?, badge? }`. |
| `/v1/end` | the server | `{ message, signature }`, `message` being `{ ticket, at, nonce }`. |
| `/v1/end` | the phone | `{ token, env, server }` |

The signature is Ed25519 over `vyre-push-v1\n<path>\n<message>`, base64url. `at` is milliseconds, at most 5 minutes off. `nonce` is 16 to 64 characters, never used twice.

Answers to a send: `200 {sent:true}`, `200 {sent:false,dead:true}` (drop the ticket), `403 refused`, `409 stale` or `seen`, `410 ticket_ended` (drop the ticket), `429 slow_down`, `502 apple_refused`, `503 not_set_up`.

One phone is rung at most 30 times a minute, counted across every server and ticket.

**A rule for the sender, when it is built:** this service can not tell whether `packet` or `collapse` is locked, so it passes on whatever it is given. The sender must lock the packet and scramble the collapse tag, and a test there must search what goes out for the words that went in.
