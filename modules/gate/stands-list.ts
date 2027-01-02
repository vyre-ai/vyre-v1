// Every held action that sends something out is decided here: what is read again at Allow, or why not. A new one fails stands-list.test.ts until it has a line.

/** capability -> "field=kind" (stands.ts reads that kind). */
export const LOCKED: Record<string, string> = {
  "automations.try_read": "vaultItemId=secret",
  "calendar.create_event": "calendarId=calendar recordIds=record",
  "calendar.delete_event": "eventId=event",
  "calendar.respond": "eventId=event",
  "calendar.update_event": "eventId=event",
  "computers.chrome.upload": "fileId=file",
  "changesets.approve": "changesetId=changeset",
  "comms.senders.set_default": "senderId=sender",
  "connections.set_secret": "connectionId=connection",
  "connectors.run": "connectionId=connection key=connector",
  "dropbox.files.restore": "connectionId=connection",
  "dropbox.files.upload": "connectionId=connection fileId=file",
  "email_builder.send_test": "emailId=email",
  "esign.send": "fileId=file recordId=record",
  "files.copy": "fileId=file",
  "files.move": "fileId=file",
  "files.restore": "fileId=file",
  "files.share_external": "fileId=file",
  "forms.link_create": "formId=form recordId=record",
  "forms.publish": "formId=form",
  "git.push": "folderId=repo",
  "git.sync": "folderId=repo",
  "google.calendar.create_event": "connectionId=connection",
  "google.calendar.delete_event": "connectionId=connection",
  "google.calendar.respond": "connectionId=connection",
  "google.calendar.update_event": "connectionId=connection",
  "google.docs.batch_update": "connectionId=connection",
  "google.docs.insert_text": "connectionId=connection",
  "google.docs.replace_text": "connectionId=connection",
  "google.drive.copy_file": "connectionId=connection",
  "google.drive.create_folder": "connectionId=connection",
  "google.drive.share_file": "connectionId=connection",
  "google.drive.trash_file": "connectionId=connection",
  "google.drive.update_file": "connectionId=connection",
  "google.drive.upload_file": "connectionId=connection fileId=file",
  "google.gmail.send_message": "attachments=file connectionId=connection",
  "google.sheets.append_values": "connectionId=connection",
  "google.sheets.batch_update": "connectionId=connection",
  "google.sheets.update_values": "connectionId=connection",
  "google.user.send_message": "attachments=file",
  "kits.publish": "kitId=kit",
  "mail.address.add": "mailboxId=mailbox",
  "mail.address.move": "fromMailboxId=mailbox mailboxId=mailbox",
  "mail.configure": "fromMailboxId=mailbox mailboxId=mailbox recordId=record",
  "mail.connect": "connectionId=connection",
  "mail.mailbox.pause": "mailboxId=mailbox",
  "mail.mailbox.resume": "mailboxId=mailbox",
  "mail.mailbox.set_sync_state": "mailboxId=mailbox",
  "mail.mailbox.update": "mailboxId=mailbox",
  "mail.route.set": "mailboxId=mailbox",
  "mail.send": "attachments=file contactId=record draftId=draft mailboxId=mailbox recordId=record senderId=sender templateKey=template",
  "mail.send_as": "attachments=file contactId=record draftId=draft mailboxId=mailbox senderId=sender",
  "mailgun.send_email": "attachments=file",
  "meetings.cancel": "meetingId=meeting",
  "meetings.schedule": "calendarId=calendar",
  "mounts.database_change": "key=connector",
  "mounts.doc_insert_text": "fileId=file",
  "mounts.doc_replace_text": "fileId=file",
  "mounts.sheet_append": "fileId=file",
  "mounts.sheet_write": "fileId=file",
  "ms.calendar.create_event": "connectionId=connection",
  "ms.calendar.delete_event": "connectionId=connection",
  "ms.calendar.respond": "connectionId=connection",
  "ms.calendar.update_event": "connectionId=connection",
  "ms.drive.create_folder": "connectionId=connection",
  "ms.drive.share_item": "connectionId=connection",
  "ms.drive.update_item": "connectionId=connection",
  "ms.drive.upload_item": "connectionId=connection fileId=file",
  "ms.mail.send_message": "attachments=file connectionId=connection",
  "ms.user.send_message": "attachments=file",
  "ms.workbook.append_rows": "connectionId=connection",
  "ms.workbook.update_range": "connectionId=connection",
  "portal.file_link": "fileId=file",
  "portal.post": "recordId=record",
  "projects.share_out": "projectId=project",
  "resend.send_email": "attachments=file",
  "sites.create": "folderId=folder",
  "sites.deploy": "siteId=site",
  "sites.env_set": "siteId=site",
  "sites.job_create": "siteId=site",
  "sites.job_update": "siteId=site",
  "sites.ops": "siteId=site",
  "sites.plan": "siteId=site",
  "sites.promote": "siteId=site",
  "sites.publish": "siteId=site",
  "sites.service_add": "siteId=site",
  "sites.ship": "siteId=site",
  "sites.update": "folderId=folder siteId=site",
  "sites.webhook_set": "siteId=site",
  "telephony.dial": "contactId=record numberId=number",
  "telephony.number.release": "numberId=number",
  "telephony.number.set_hours": "numberId=number",
  "telephony.number.set_recording": "numberId=number",
  "telephony.number.set_route": "numberId=number",
  "telephony.send_sms": "contactId=record mediaFileIds=file numberId=number senderId=sender",
  "terminal.file.put": "fileId=file",
  "vault.export_env": "folderId=secrets itemIds=secret",
  "views.publish": "viewId=view",
  "views.share_external": "viewId=view",
  "webhooks.send_delivery": "webhookId=webhook",
  "webhooks.test": "webhookId=webhook",
  "webhooks.update": "webhookId=webhook",
  "automations.confirm_mine": "automationId=automation",
  "automations.make_live": "automationId=automation",
  "automations.promote": "automationId=automation",
  "automations.proposal.accept": "automationId=automation",
  "automations.set_enabled": "automationId=automation",
};

/** Everything that goes out is written in the request itself, which is fixed from the moment it is held. */
export const ALL_IN_THE_REQUEST: string =
  "automations.code_reach automations.draft_connector automations.open_document automations.open_mcp automations.http_read automations.http_send automations.read_docs automations.read_link backup.export_start backup.run chat.message_person " +
  "computers.chrome.read computers.chrome.send computers.chrome.send_delete computers.chrome.send_pay connections.create connectors.push documenso.create " +
  "docusign.create dropbox_sign.create dropbox.files.create_folder dropbox.files.delete engine.crew.push github.issue.close github.issue.comment " +
  "github.pull_request.close github.pull_request.comment google.docs.create_document google.gmail.trash_message google.sheets.create_spreadsheet " +
  "mail.domain.add mail.mailbox.set_privacy mail.route.remove mail.setup.test_send mail.template.for_document.clear mailgun.domains.create " +
  "mailgun.domains.delete mailgun.routes.create ms.drive.delete_item ms.drive.restore_item ms.mail.delete_message network.relay_set " +
  "notifications.delegate.set resend.domains.create resend.domains.delete sites.backup_download sites.preview_promote spaces.export sync_specs.preview " +
  "sync_specs.sample sync_specs.survey sync_specs.validate sync_types.undo_push telephony.number.assign telephony.number.import twilio.a2p.attach_number " +
  "twilio.call.create twilio.call.update twilio.number.buy twilio.number.configure twilio.number.release twilio.recording.delete vault.items.export_mine " +
  "webhooks.create webhooks.replay_delivery";

/** The fields that point at something and are not read again, by why. */
export const NOT_LOCKED: ReadonlyArray<{ why: string; fields: string }> = [
  {
    why: "It lives in the other app and Vyre keeps no copy to compare.",
    fields:
      "documenso.cancel.remoteId docusign.cancel.remoteId dropbox_sign.cancel.remoteId github.issue.create.repo github.issue.update.repo " +
      "github.me.approve.repo github.pull_request.create.repo github.pull_request.merge.repo github.pull_request.request_review.repo " +
      "github.pull_request.update.repo google.calendar.create_event.calendarId google.calendar.delete_event.calendarId google.calendar.delete_event.eventId " +
      "google.calendar.respond.calendarId google.calendar.respond.eventId google.calendar.update_event.calendarId google.calendar.update_event.eventId " +
      "google.docs.batch_update.documentId google.docs.insert_text.documentId google.docs.replace_text.documentId google.drive.copy_file.fileId " +
      "google.drive.copy_file.parentId google.drive.create_folder.parentId google.drive.share_file.fileId google.drive.trash_file.fileId " +
      "google.drive.update_file.addParentId google.drive.update_file.fileId google.drive.update_file.removeParentId google.drive.upload_file.parentId " +
      "google.drive.upload_file.remoteId google.gmail.send_message.threadId google.sheets.append_values.spreadsheetId " +
      "google.sheets.batch_update.spreadsheetId google.sheets.update_values.spreadsheetId google.user.send_message.accountId " +
      "google.user.send_message.threadId mailgun.routes.delete.routeId mailgun.send_email.mailboxId ms.calendar.create_event.calendarId " +
      "ms.calendar.delete_event.eventId ms.calendar.respond.eventId ms.calendar.update_event.calendarId ms.calendar.update_event.eventId " +
      "ms.drive.create_folder.driveId ms.drive.create_folder.parentId ms.drive.share_item.driveId ms.drive.share_item.itemId ms.drive.update_item.driveId " +
      "ms.drive.update_item.itemId ms.drive.update_item.parentId ms.drive.upload_item.driveId ms.drive.upload_item.folderId ms.drive.upload_item.remoteId " +
      "ms.mail.send_message.conversationId ms.user.send_message.accountId ms.user.send_message.conversationId ms.workbook.append_rows.driveId " +
      "ms.workbook.append_rows.itemId ms.workbook.update_range.driveId ms.workbook.update_range.itemId resend.send_email.mailboxId " +
      "stripe.invoice.send.invoiceId stripe.refund.create.paymentIntentId stripe.subscription.cancel.subscriptionId twilio.sms.send.numberId " +
      "zoom.meetings.delete.meetingId",
  },
  {
    why: "It cannot be changed once it exists (a sent message, an envelope, a report, a call).",
    fields:
      "esign.cancel.envelopeId esign.remind.envelopeId mail.delivery.retry.messageId mail.send.replyToMessageId mail.send_as.replyToMessageId " +
      "reports.send_to_vyre.reportId telephony.send_sms.replyToId telephony.transfer.callId",
  },
  {
    why: "The words are in the request itself, which is already fixed.",
    fields:
      "esign.send.places mail.configure.documentId mail.configure.key mail.template.for_document.set.documentId mail.template.for_document.set.key " +
      "mail.template.reset.key mail.template.save.key sync_specs.apply.spec",
  },
  {
    why: "It names the portal account it goes to, and nothing reads one back.",
    fields:
      "portal.file_link.accountId portal.post.accountId",
  },
  {
    why: "A handle to a secret: its value is never read for this.",
    fields:
      "mail.configure.passwordHandle mail.smtp.set.passwordHandle mail.smtp.verify.passwordHandle",
  },
  {
    why: "It only says where inside Vyre this is done, not what goes out.",
    fields:
      "automations.step_ask.threadId calendar.create_event.bookedByAgentId computers.chrome.api.computerId computers.chrome.upload.computerId computers.chrome.upload.tabId engine.mcp.call.agentId huddles.bring.huddleId " +
      "mail.address.add.domainId mail.address.move.domainId mail.configure.domainId mail.domain.set_default.domainId mail.mailbox.create.agentId " +
      "mail.mailbox.update.agentId mail.route.set.domainId mail.send.documentId mounts.database_change.databaseId sites.create.computerId " +
      "sites.job_update.jobId sites.update.computerId telephony.number.buy.assigneeId webhooks.send_delivery.eventId",
  },
];
