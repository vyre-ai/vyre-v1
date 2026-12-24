// The capabilities whose result is the same for anyone allowed to read their resource: no handler narrowing by person, no field hidden or masked per reader, no part of the answer
// about the reader. Invoke.decide (invoke.ts) says yes for a result read in another person's turn only when the capability is listed here, so a shared session log
// (agent/src/engine/loop.ts screenFor) shows one person's result to another only when they would have got the same answer. Default off: a capability is added only after its
// handler has been read for it, and the reason goes beside it.
//
// Read and left out (12 Dec 2026), each because the answer depends on who reads it:
//   records.get, records.query, records.search   fields are hidden per reader (host/src/daemon/record-access.ts project and collection)
//   files.get, files.read, files.versions       redaction per reader (modules/files, the redact world)
//   tasks.get                                   adds yourTurn: whether the next move is the reader's (modules/tasks/projections.ts out)
//   calendar.get_event                          adds `mine`: the reader's own address and answer (modules/calendar/handlers/events.ts getEvent)
//   every level 'member' read, list, search     the handler narrows to what the reader may see
export const SAME_FOR_ANY_READER: ReadonlySet<string> = new Set([
  // modules/forms/handlers/index.ts get: the form row, its settings, fields, published choices, look and logic. Nothing reads the caller; the submission count is the form's own.
  "forms.get",
]);
