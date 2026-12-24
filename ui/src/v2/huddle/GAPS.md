# Huddle: what the product cannot answer yet

`live.ts` answers what 1.0 has today: voice on or off (`talk.status`), the agents (`agents.list`), phone calls (`telephony.call.list`, answer, decline, hangup, dial, record), past calls and a transcript (`meetings.list`, `meetings.transcript.get`).
The surface renders fully from `sample.ts` meanwhile. Where an action is not wired, `live.ts` answers `{ ok: false }` and the surface leaves the screen as it was.

| Query or action | Shape needed | Owner |
|---|---|---|
| `huddle.call` stream of who speaks | A watch that pushes `{ speaking, captions (last three lines), keeps }` as people and agents talk. 1.0 has `talk.session` (a provider, a url and protocols for the audio) and no event for a caption or a speaker. Needs `talk.caption` and `talk.speaker` events | talk |
| `huddle.call` cast and the page being pointed at | `cast: Member[]` for the room now, `page` and `pointing` when an agent shows a table | talk, with the goal module |
| `huddle.mute` | Mute the person's own microphone on the session and say so to the room | talk |
| `huddle.bring` | Bring an agent or a person into the call, or join a Zoom by link (`meetings.ingest` joins a recording, not a call) | talk, meetings |
| `huddle.after` (changes, owner, task, "Next report at 17:00") | What a call changed as `Change[]`, each with the goal or agent it changed and the task made; `huddle.undo` to take one back | goals, tasks |
| `voices.list` and `voice.set` | A voice per agent (`agents.config` has no voice field), the list of voices a provider offers, and `voice.play` for a short sample | agents, talk |
| `ring.get` and `ring.answer` | A scheduled huddle that is starting: title, who is in, the agenda lines; Join and Later | scheduler-api, talk |
| `plan.get`, `plan.set`, `plan.answer`, `agenda.add` | The recurring huddle: day, time, length, calendar, chair, members, agenda lines with who brought them and what each opens | scheduler-api |
| `transcript.get` decided, checked, unsure | `decided[]` with owner and line, `checked` (names matched to Leads, numbers checked against a table, promises made into tasks), `unsure[]` words | meetings |
| `transcript.fix` | Correct a word everywhere in one call and keep it for every later call | meetings |
| `calls.find` ranking and `why` | `meetings.list` has titles only. Needs search across decisions and sentences, with the reason each matched | search |
| `phone.get` org, notes, voicemail text | The company, the notes shown before a call, a voicemail's one line summary and its words (`telephony.call.get` has the recording, no transcript here) | telephony |
| `phone.answer` for `mira` and `text` | Let an agent take a call or answer a missed call by text | telephony, agents |
| Recording consent line | The surface says "This call is recorded, and the guest was told". `telephony.record` takes `consent.announced`; the surface never sets it, so the server may refuse a start | telephony |

## After the shared providers (17 Dec)
`live.ts` now exports `maps`: one capability per name. Mapped: `huddle.call` (`talk.status`: the room has only the person; who speaks and what is said need the events in the first table), `voices.list` (`agents.list`, no voices), `phone.get` (`telephony.call.list`), `calls.find` (`meetings.list`, title match), `transcript.get` (`meetings.transcript.get`), and the phone actions `phone.answer` (`telephony.answer`), `phone.later` (`telephony.decline` to voicemail), `phone.cancel` (`telephony.hangup`) and `phone.record` (`telephony.record`, never with consent).
Not mapped: `huddle.after`, `huddle.mute`, `huddle.bring`, `huddle.leave`, `huddle.undo`, `voice.set`, `ring.get`, `ring.answer`, `plan.get`, `plan.set`, `plan.answer`, `agenda.add`, `transcript.fix`, `phone.mira`, `phone.dial` (needs a number id and an idempotency key), `phone.callback` and `phone.text`.

## Mute, Leave and the lines (17 Dec)
Mapped: the lines of a call are `huddle.lines` (`meetings.transcript.get`, by the meeting's id), shown as the captions when there are any; End call on the phone is `phone.cancel` (`telephony.hangup`).
Not mapped: Mute and Leave in a huddle with agents. `talk.*` is dictation (a speech to text socket for the composer), not a room with agents in it, so there is nothing to mute and nothing to leave. Names needed: `huddles.mute { huddleId, muted }` and `huddles.leave { huddleId }`, with `huddles.start`, `huddles.bring` and an event stream of who speaks. Until then Mute and Leave answer "not available yet" and the screen stays as it was.

## The huddle's own controls (17 Dec, branch v2-huddles, not merged)
Mapped on the names b4-model gave: `huddle.mute` is `huddles.mute { huddleId, on }`, `huddle.leave` is `huddles.leave { huddleId }`, `huddle.bring` is `huddles.bring { huddleId, via, member | contact }` (a person of the Space by member, a Zoom link by link). Until that branch is merged the capabilities do not exist and these three answer "not available yet".
Still to map when the shape is known: `huddle.call` and its cast from `huddles.get`, and who speaks from the `huddle.speaking` event (a stream). Delivery of a ring, SMS or mail to an outside guest is not this surface's: it listens to nothing and sends nothing; the product delivers on `huddle.invited`.

## The live huddle (17 Dec, with v2-huddles merged)
Live now: joining a thread's huddle is `huddles.start` (`huddle.join`); the room (`huddle.call`) is `huddles.get` and follows the `hroster` frame; Mute, Leave and Bring in are `huddles.mute`, `huddles.leave`, `huddles.bring` by the huddle's id. The surface opens the microphone and the audio mesh (`lib/huddle-mesh.ts`, signals as `huddles.signal`), plays the agent's `haudio` frames and drops them on `hcut` (`lib/speech.ts`, Web Audio), and shows "Huddles hold up to 4 people for now." when the room is full. `huddle.browser.test.ts` runs it in real Chromium on a booted daemon: two people hear each other, an agent's line plays, and a person talking over it cuts it.
Needs from the host (asked of s0-host): the built-in stream `session.frames` (`{ types }` in, the app's sync-socket frames of those types out). Without it the stream says unavailable: the surface joins and sends, but hears no signal, no roster change and no agent voice.
ICE servers: read from the answer of `huddles.start` (`ice: { servers, ttl }`, credentials from the relay the Space host runs, valid 30 minutes) and given to every peer connection; with none in the answer the connection is made with none. At half of the credentials' life the mesh (`lib/huddle-mesh.ts`, `refreshIce`) asks `huddles.ice` and restarts each link's ICE with the new servers.
Not done: Bring in of an outside guest (a phone number, an email) is outward and held by the Gate; the surface only brings a member or a Zoom link. Who is speaking is read from the roster's floor and `speaking`, not from the `huddle.speaking` event itself. Captions and "So far" still come from `huddle.lines` and the call; the room does not carry them.
