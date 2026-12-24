# validation.version_conflict

The row changed since it was read (base version mismatch).

HTTP 409. Retryable: yes.

## Raised by

- automations.confirm_mine
- automations.draft.save
- automations.make_live
- automations.proposal.accept
- automations.update
- calendar.update_event
- dropbox.files.create_folder
- dropbox.files.delete
- dropbox.files.upload
- files.review
- files.save
- files.write
- goals.update
- google.docs.insert_text
- journeys.design
- journeys.move_stage
- mounts.doc_insert_text
- notes.update
- records.update
- sheets.update_row
- sheets.upsert_row
- sites.update
- sync.push
- vault.item.update
