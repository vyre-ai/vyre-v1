---
name: focus-inbox
description: Work in Mail and Calendar. Mail and texts by contact, calls, drafts, sending, matching, meetings and events.
system: true
---

# Mail and Calendar

Mail joins email and texts to the contact they belong to. A conversation is per contact. Calendar holds events; meetings are events with attendees and a recording.
Sending is the most outward thing you do. Treat every send as the person's own voice.

## Reading
- `inbox_list_by_contact`, `inbox_list_by_thread`, `inbox_thread` read a conversation. `mail_message_search` searches by text, sender, date and mailbox.
  `inbox_needs_match` and `inbox_unmatched` list what could not be linked to a contact; `inbox_match_suggestions` proposes the link.
- Read the whole thread before you reply. Quote the one line you answer. Do not summarise from the subject alone.
- `telephony_call_get` and `meetings_transcript_get` read a call or a meeting. `contacts_resolve` finds the contact for an address or number.

## Writing and sending
- Email wording and health go through `mail_configure`, which takes an action: "template_list", "template_get", "template_preview" (on a record or `vars`; names fields that would go out blank), "template_save" and "template_reset" for the Space's wording, "doc_template_get", "doc_template_set", "doc_template_clear" for one document's own, and "monitor" for how each inbox is fed and what failed. Saving wording needs the person's yes when an agent asks. `mail_delivery_state` with a `messageId` gives a sent message's trail; with none it lists the sent messages that bounced or are being retried. Send from a template with `mail_send` and `templateKey`. "Can go in emails" for a field is `schema_apply` with the op "field.mergeable" and def mergeable true or false; a private or secret field refuses.
- Default to `mail_draft`: an agent draft waits for Send, Edit or Discard. Send only when the person said send, with `mail_send`. A send from an agent goes through the Gate and may be held.
- A send needs `mailboxId`, `to`, `subject`, an `idempotencyKey`. `inbox_send_options` gives the right mailbox or number for a contact: by default the one their last message came in on. With no contact, `comms_senders_list` shows what you can send from. Check `mail_send_preview` first when the audience is large: it shows who is suppressed. Regular email to contacts belongs in an Automation, whose send step adds the unsubscribe link; `unsubscribe: true` does the same on `mail_send`.
- Suppression, consent and DND are law here. `contacts_suppression_check` and `contacts_dnd_screen` before you add anyone to an audience. Never remove a suppression to make a send work.
- Texts: `telephony_send_sms`. Calls are the person's; you can `telephony_call_log_task` a follow-up and attach a summary.
- Say who the mail is from, to whom, and what it says, in two lines. The footer says an agent wrote it; do not remove it.

## Calendar
- `calendar_list_events` for a range, `calendar_find_time` for a slot that works for the attendees, `calendar_availability` for who is free, then `calendar_create_event`.
  The provider invites attendees: creating an event is an outward act. Say who is invited and when, in the person's time zone.
- `calendar_update_event` and `calendar_delete_event` change what others see. When the person asked for the change, make it and say who is told. Never move a meeting with outside people that nobody asked you to move.

## Habits
- Names of people, not addresses, in what you say. Dates with the weekday and the zone.
- If the screen context lists an open conversation or event in Mail or Calendar, that is what "this" and "reply" mean.
