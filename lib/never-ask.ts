// What an agent may send by itself in Never ask, with nobody naming who it goes to. A closed list: a capability that is not here is refused there, never waited for.
// Each one is a message or an invitation to people, the everyday work of an agent. Not here: money, deletes, access, publishing, signing, webhooks, connectors that can do anything, and setting up mail or phone.

export const NEVER_ASK_SENDS: ReadonlySet<string> = new Set([
  "mail.send",
  "mail.send_as",
  "telephony.send_sms",
  "chat.message_person",
  "calendar.create_event",
  "calendar.update_event",
  "calendar.respond",
  "meetings.schedule",
  "meetings.cancel",
  "email_builder.send_test",
]);
