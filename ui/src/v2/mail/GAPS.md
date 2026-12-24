# Mail: what the product cannot answer yet

`live.ts` answers what 1.0 can today (Inbox conversations and their threads, drafts, mail and text sends through the gate, today's calendar, a search, a discard).
Each line below is a query or action that returns empty or a plain answer until a module owns it. The surface renders fully from `sample.ts` meanwhile.

| Query or action | Shape needed | Owner |
|---|---|---|
| `mail.overview.answered` (21 in the sample) | `inbox.list_by_contact` gains `handledBy: 'agent'` and the agent's one-line `said`; rows the agent answered since a time, each with the question and the reply it sent | inbox |
| `mail.overview.filed` | `{ kind: 'newsletters' or 'receipts' or 'notifications', who, subj }` per mail the agent filed without showing | inbox |
| `needs[].why` and `needs[].sum` | The agent's one-sentence summary and the reason it came to the person (a rule name), on the conversation row. Today `sum` is the last preview and `why` is a fixed phrase | inbox, with the agents module |
| `mail.rules` (the four sentences and their choices) | `{ topics, contracts, refunds, name, attach, news, custom }` as in `queries.ts`, read and written, each choice with its effect on today's mail | agents or governance |
| `mail.rule` action | Write one rule value, a custom sentence, and a reason from "Not like this" | agents or governance |
| `mail.heart` action | Keep a reply as the way to answer that kind of mail (and take it back) | agents |
| `mail.compose` | The agent writes a draft (to, address, subject, body) from one sentence | agents (a run, not a read) |
| `mail.reword` | The agent rewrites a draft from "make it shorter" | agents |
| `mail.find` ranking and `why` | `mail.message.search` returns messages; the reason each matched ("From Dana, last Friday, with a contract attached") is needed | search |
| Undo for ten seconds | `mail.send` and `telephony.send_sms` take `sendAt` or a `holdFor` so a send leaves after a window and `mail.undo` cancels it by task id. Until then `live.ts` returns `undoable: false` and the surface shows no Undo | mail, telephony |
| `needs[].stuck.found` | The address the agent found for a bounced contact (`mail.delivery.trail` gives the bounce, not a better address) | mail |
| `person.get` deal, calls, notes agents kept | One read: the open deal sentence, calls, and `[agent, note]` pairs for a contact | records or contacts-link |
| `day.overview.ask` (a person asking to move a meeting) | A pending request on a calendar event: who, the proposed time, the current time | calendar |
| `day.overview.arranged` (what the agent booked, moved and declined, each with a reason) | Agent calendar actions as a list with `why` and an undo handle | calendar, ledger |
| `day.answer` for `move`, `keep`, `say` | Answer the request (move the event, keep it, or send a reply) | calendar |
| `day.undo`, `mail.undo` for non send actions | Take back a move, a booking or a decline | calendar |
| `texts.overview.numbers[].effect` | Texting numbers already come from `telephony.number.list`; the per number effect line is prose from the product | telephony |
| Waiting count across the three | `inbox.counts` counts unread, not what needs the person; the surface counts from the rows it loaded | inbox |

From the first slice's report: the product has no sandboxed frame for an HTML mail today. The Inbox draws the server's sanitised HTML straight into the page
(`MailHtml` in `apps/app/src/places/inbox/contacttab/parts.tsx`). The surface does not copy that. It reuses the one sandbox pattern the product has
(`DIAGRAM_CSP` and `diagramFrameProps` in `ui/src/stream/Blocks.tsx`: `sandbox=""` and a policy of `default-src 'none'`) for a mail frame in `model.ts`.

For the security review: mail HTML is the server's sanitised HTML (`sanitizeHtml` in `lib/mail-parse.ts`, already applied on the server path) plus a sandboxed frame in the surface (`sandbox=""`, a policy of `default-src 'none'`, pictures only after a press, links as buttons through `onOpen`). The Inbox's own path injects the sanitised HTML without a frame. The surface never sanitises anything itself and never takes a raw body.

## After the shared providers (17 Dec)
`live.ts` now exports `maps`: one capability per name. Mapped: `mail.overview` and `texts.overview` (`inbox.list_by_contact`: the rows with a draft, a bounce or a Do not contact mark, with the last preview as the thread), `day.overview` (`calendar.list_events`, the day passed in by the surface from `ctx.now`; "Next" and Done follow it), `person.get` (`inbox.threads`), `mail.find` (`mail.message.search`), `mail.send` (`mail.send`), `text.send` (`telephony.send_sms`) and `mail.discard` (`mail.drafts.discard`).
Not mapped, and so "not available yet": the thread and the draft of a row (one capability per name gives the list only; the thread needs `inbox.threads` and the draft `mail.message.get` per row), `mail.images`, `mail.compose`, `mail.reword`, `day.find`, `day.answer`, `mail.undo`, `mail.heart`, `mail.rule`, `day.undo`, and `day.add` (`calendar.create_event` needs a `calendarId` and the person's default calendar is not a read the surface has).

## Undo and Leave it (17 Dec)
Mapped: Leave it on a draft is `mail.discard` (`mail.drafts.discard`); Leave it or Undo on a send the Gate holds is `mail.withdraw` (`tasks.withdraw`, by the `taskId` the send answered with). Both are tested against a fake client.
Undo of a send that is still waiting to leave is `mail.undo`, mapped to `mail.send_cancel { messageId }` (branch `v2-mail-undo`, names from b9-setup): `mail.send` answers `status: queued`, `messageId` and `holdUntil` (it holds for 10 seconds for a person at a screen), the line reads "Sending to ..." and offers Undo until `holdUntil`, then "Sent to ...". A refusal ("It has already gone out, so it cannot be undone." and the others) comes back as the product's own sentence and the line returns without Undo. Until that branch is merged the capability does not exist: the send answers `sent` with no `holdUntil`, and the surface offers no Undo.
