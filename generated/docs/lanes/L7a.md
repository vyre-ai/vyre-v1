# Lane L7a: brief skeleton

Generated from the manifests. The lead completes it by hand (spec sections, reused 0.6 files, traps, first two hours).

## Modules

### access

Capabilities to implement: 81. Events to emit: 21. Contract tests that must go green: `generated/tests/access/`.

Capabilities:
- access.actors.create (write, access.manage, level view, gate access)
- access.actors.list (read, access.manage, level view)
- access.actors.redeem (write, grant only, level view)
- access.actors.revoke (write, access.manage, level view, gate authority)
- access.actors.set_engineer_mcp (write, access.manage, level view, gate authority)
- access.actors.update (write, access.manage, level view, gate authority)
- access.agents_can_call.get (read, grant only, level member)
- access.agents_can_call.set (write, grant only, level view, gate authority)
- access.audience_set (write, grant only, level view, gate authority)
- access.automation_senders (write, grant only, level view, gate authority)
- access.check (read, access.manage, level view)
- access.clears (read, grant only, level view)
- access.client_link (read, grant only, level view)
- access.company_holds (read, grant only, level member)
- access.connector_builder.grant (write, access.manage, level view, gate admit)
- access.connector_builder.status (read, grant only, level view)
- access.deciders (read, grant only, level view)
- access.exceptions.explain (read, access.manage, level view)
- access.exceptions.lapse (write, grant only, level view)
- access.exceptions.list (read, access.manage, level view)
- access.exceptions.remove (write, access.manage, level view, gate authority)
- access.exceptions.set (write, access.manage, level view, gate access)
- access.folder_narrow (write, grant only, level view)
- access.grants.list (read, access.manage, level view)
- access.grants.update (write, grant only, level view, gate admit)
- access.groups.add_member (write, access.manage, level view, gate admit)
- access.groups.create (write, access.manage, level view, gate authority)
- access.groups.defaults_get (read, grant only, level view)
- access.groups.defaults_set (write, access.manage, level view, gate authority)
- access.groups.delete (write, access.manage, level view, gate authority)
- access.groups.get (read, grant only, level view)
- access.groups.list (read, grant only, level view)
- access.groups.remove_member (write, access.manage, level view, gate authority)
- access.groups.update (write, access.manage, level view, gate authority)
- access.join_share (write, grant only, level view, gate authority)
- access.labels.list (read, grant only, level view)
- access.labels.set (write, policy.manage, level view, gate authority)
- access.lists (read, grant only, level view)
- access.make_owner (write, grant only, level view, gate transfer)
- access.policies.list (read, policy.manage, level view)
- access.policies.reset (write, policy.manage, level view, gate authority)
- access.policies.set (write, policy.manage, level view, gate access)
- access.principals.effective (read, access.manage, level view)
- access.principals.get (read, grant only, level view)
- access.principals.list (read, grant only, level member)
- access.projection_health (read, grant only, level view)
- access.propose_change (write, grant only, level view)
- access.provider_check (read, grant only, level view)
- access.reach (read, grant only, level member)
- access.reach_grant (write, grant only, level view, gate none)
- access.record_marks (read, grant only, level view)
- access.request (write, grant only, level member)
- access.requests.approve (write, grant only, level view, gate admit)
- access.requests.decline (write, grant only, level view)
- access.requests.list (read, grant only, level view)
- access.reviews.close (write, access.manage, level view)
- access.reviews.decide (write, access.manage, level view, gate authority)
- access.reviews.get (read, access.manage, level view)
- access.reviews.list (read, access.manage, level view)
- access.reviews.start (write, access.manage, level view)
- access.roles.apply (write, access.manage, level view, gate access)
- access.roles.assign (write, access.manage, level view, gate admit)
- access.roles.create (write, access.manage, level view, gate access)
- access.roles.delete (write, access.manage, level view, gate authority)
- access.roles.get (read, grant only, level view)
- access.roles.list (read, grant only, level view)
- access.roles.preview (read, access.manage, level view)
- access.roles.unassign (write, access.manage, level view, gate authority)
- access.roles.update (write, access.manage, level view, gate access)
- access.share (write, grant only, level view, gate access)
- access.shares_of (read, grant only, level view)
- access.tv_lists (write, grant only, level view, gate authority)
- access.unshare (write, grant only, level view, gate authority)
- access.view_as (read, access.manage, level view)
- folders.create (write, grant only, level view)
- folders.delete (write, grant only, level manage, gate delete)
- folders.list (read, grant only, level view)
- folders.move (write, grant only, level manage, gate authority)
- folders.place (write, grant only, level view, gate authority)
- folders.rename (write, grant only, level manage)
- folders.unplace (write, grant only, level view)

Events:
- access.changed
- access.declined
- access.everyone_defaults_changed
- access.exception_removed
- access.exception_set
- access.granted
- access.requested
- access.shared_with
- access_review.closed
- access_review.opened
- folder.shared
- grant.created
- grant.revoked
- grant.updated
- item.moved
- policy.changed
- principal.created
- principal.reactivated
- principal.suspended
- token.revoked
- view_as.started

### audit

Capabilities to implement: 10. Events to emit: 4. Contract tests that must go green: `generated/tests/audit/`.

Capabilities:
- audit.append (write, grant only, level view)
- audit.archive (write, grant only, level view, gate authority)
- audit.archives.list (read, audit.read, level view)
- audit.chain_health (read, grant only, level view)
- audit.checkpoint (write, grant only, level view)
- audit.checkpoints.list (read, audit.read, level view)
- audit.export (read, audit.read, level view)
- audit.get (read, audit.read, level view)
- audit.list (read, audit.read, level view)
- audit.verify (read, audit.read, level view)

Events:
- audit.archived
- audit.checkpointed
- audit.exported
- audit.verified

### devices

Capabilities to implement: 15. Events to emit: 6. Contract tests that must go green: `generated/tests/devices/`.

Capabilities:
- devices.epoch (read, grant only, level view)
- devices.epoch_bump (write, grant only, level view, gate authority)
- devices.get (read, grant only, level view)
- devices.list (read, access.manage, level view)
- devices.mine (read, grant only, level view)
- devices.presence (read, grant only, level view)
- devices.purge_ack (write, grant only, level view)
- devices.register (write, grant only, level view, gate authority)
- devices.rename (write, grant only, level view)
- devices.revoke (write, grant only, level view, gate authority)
- devices.revoke_others (write, grant only, level view, gate authority)
- devices.rotate_space_key (write, access.manage, level view, gate authority)
- devices.sessions.list (read, grant only, level view)
- devices.sessions.revoke (write, grant only, level view, gate authority)
- devices.touch (write, grant only, level view)

Events:
- device.purged
- device.registered
- device.revoked
- epoch.bumped
- session.revoked
- session.started

### governance

Capabilities to implement: 15. Events to emit: 6. Contract tests that must go green: `generated/tests/governance/`.

Capabilities:
- governance.erase.apply (write, policy.manage, level view, gate delete)
- governance.erase.find (read, policy.manage, level view)
- governance.erase.list (read, policy.manage, level view)
- governance.holds.list (read, records.hold, level view)
- governance.holds.place (write, records.hold, level view)
- governance.holds.release (write, records.hold, level view, gate authority)
- governance.jobs.list (read, policy.manage, level view)
- governance.jobs.run_now (write, policy.manage, level view, gate authority)
- governance.jobs.tick (write, grant only, level view, gate authority)
- governance.jobs_health (read, grant only, level view)
- governance.retention.get (read, policy.manage, level view)
- governance.retention.reset (write, policy.manage, level view, gate authority)
- governance.retention.set (write, policy.manage, level view, gate authority)
- governance.tombstones.list (read, policy.manage, level view)
- governance.tombstones.reapply (write, grant only, level view, gate delete)

Events:
- erase.completed
- erase.started
- hold.placed
- hold.released
- retention.purged
- tombstones.reapplied

### identity

Capabilities to implement: 38. Events to emit: 11. Contract tests that must go green: `generated/tests/identity/`.

Capabilities:
- identity.change_password (write, grant only, level view, gate authority)
- identity.claim_owner (write, grant only, level view, gate authority)
- identity.github_link (write, grant only, level view, gate signin_change)
- identity.github_sign_in (write, grant only, level view, gate authority)
- identity.github_unlink (write, grant only, level view, gate signin_change)
- identity.keys_get (read, grant only, level view)
- identity.keys_put (write, grant only, level view, gate authority)
- identity.link_account (write, grant only, level view, gate authority)
- identity.pair_create (write, grant only, level view, gate authority)
- identity.pair_redeem (write, grant only, level view, gate authority)
- identity.passkey_register (write, grant only, level view, gate authority)
- identity.passkey_remove (write, grant only, level view, gate authority)
- identity.recovery_fetch (write, grant only, level view, gate authority)
- identity.recovery_restore (write, grant only, level view, gate authority)
- identity.recovery_save (write, grant only, level view, gate authority)
- identity.reset_complete (write, grant only, level view, gate authority)
- identity.reset_preview (read, access.manage, level view)
- identity.reset_start (write, access.manage, level view, gate authority)
- identity.scan_approve (write, grant only, level view, gate authority)
- identity.scan_cancel (write, grant only, level view, gate authority)
- identity.scan_claim (write, grant only, level view, gate authority)
- identity.scan_collect (write, grant only, level view, gate authority)
- identity.scan_start (write, grant only, level view, gate authority)
- identity.scan_status (read, grant only, level view)
- identity.security.get (read, grant only, level view)
- identity.sign_in (write, grant only, level view, gate authority)
- identity.sign_in_options (read, grant only, level view)
- identity.sign_out (write, grant only, level member)
- identity.sso_join_start (write, grant only, level view, gate authority)
- identity.sso_link (write, grant only, level view, gate authority)
- identity.sso_sign_in (write, grant only, level view, gate authority)
- identity.totp_begin (write, grant only, level view, gate authority)
- identity.totp_confirm (write, grant only, level view, gate authority)
- identity.totp_remove (write, grant only, level view, gate authority)
- identity.username_available (read, grant only, level view)
- identity.verify_second_factor (write, grant only, level view, gate authority)
- identity.whoami (read, grant only, level member)
- invites.accept_create_account (write, grant only, level view)

Events:
- account.linked
- factor.enrolled
- factor.removed
- github.linked
- github.unlinked
- keys.stored
- password.changed
- password.reset
- recovery.saved
- signin.failed
- signin.succeeded

### members

Capabilities to implement: 44. Events to emit: 9. Contract tests that must go green: `generated/tests/members/`.

Capabilities:
- company.access_log (read, connectors.manage, level view)
- company.check (write, connectors.manage, level edit)
- company.connect (write, connectors.manage, level edit, gate connection_change)
- company.disconnect (write, connectors.manage, level edit, gate connection_change)
- company.guide (read, connectors.manage, level view)
- company.people_done (write, connectors.manage, level edit, gate authority)
- company.probe (write, connectors.manage, level edit)
- company.script (read, connectors.manage, level view)
- company.start (write, connectors.manage, level edit, gate authority)
- company.status (read, connectors.manage, level view)
- company.sweep (write, connectors.manage, level edit)
- members.accept (write, grant only, level view)
- members.invites.create (write, members.invite, level view, gate admit)
- members.invites.extend (write, members.invite, level view, gate admit)
- members.invites.guest (write, grant only, level member, gate authority)
- members.invites.list (read, members.invite, level view)
- members.invites.preview (read, grant only, level view)
- members.invites.revoke (write, members.invite, level view, gate authority)
- members.join_link.create (write, members.invite, level view, gate admit)
- members.join_link.disable (write, members.invite, level view)
- members.join_link.get (read, members.invite, level view)
- members.join_link.preview (read, grant only, level view)
- members.join_link.request (write, grant only, level view)
- members.join_link.rotate (write, members.invite, level view, gate admit)
- members.join_requests.approve (write, members.invite, level view, gate admit)
- members.join_requests.decline (write, members.invite, level view)
- members.join_requests.list (read, members.invite, level view)
- members.joins.list (read, members.invite, level view)
- members.joins.retry (write, members.invite, level view, gate admit)
- members.list (read, grant only, level member)
- members.reactivate (write, members.remove, level view, gate admit)
- members.remove (write, members.remove, level view, gate delete)
- members.remove_preview (read, members.remove, level view)
- members.second_factor.report (read, policy.manage, level view)
- members.sign_in_github.clear (write, policy.manage, level view, gate signin_change)
- members.sign_in_github.get (read, policy.manage, level view)
- members.sign_in_github.set (write, policy.manage, level view, gate signin_change)
- members.sign_in_policy.get (read, policy.manage, level view)
- members.sign_in_policy.set (write, policy.manage, level view, gate signin_change)
- members.sso.list (read, policy.manage, level view)
- members.sso.remove (write, policy.manage, level view, gate signin_change)
- members.sso.set (write, policy.manage, level view, gate signin_change)
- members.sso.test (read, policy.manage, level view)
- members.suspend (write, members.remove, level view, gate admit)

Events:
- member.invite_revoked
- member.invited
- member.join_link_changed
- member.join_request_declined
- member.join_requested
- member.join_stuck
- member.joined
- member.removal_plan_applied
- member.removed

### settings

Capabilities to implement: 21. Events to emit: 7. Contract tests that must go green: `generated/tests/settings/`.

Capabilities:
- license.activate (write, server.update, level manage, gate authority)
- license.install (write, server.update, level manage, gate authority)
- license.status (read, grant only, level view)
- settings.contact.status (read, grant only, level view)
- settings.contact.verify_confirm (write, grant only, level view)
- settings.contact.verify_start (write, grant only, level view)
- settings.copy_profile (write, grant only, level view)
- settings.copy_source (read, grant only, level view)
- settings.floor_set (write, policy.manage, level view, gate authority)
- settings.get (read, grant only, level view)
- settings.kit.get (read, grant only, level member)
- settings.kit.set_mine (write, grant only, level view)
- settings.kit.set_space (write, kits.install, level view, gate authority)
- settings.list (read, grant only, level view)
- settings.pages (read, grant only, level member)
- settings.public_of (read, grant only, level view)
- settings.reset (write, grant only, level view, gate authority)
- settings.reset_space (write, policy.manage, level view, gate authority)
- settings.search (read, grant only, level view)
- settings.set (write, grant only, level view, gate authority)
- settings.set_space (write, policy.manage, level view, gate authority)

Events:
- license.changed
- settings.changed
- settings.contact_code_failed
- settings.contact_code_sent
- settings.contact_unverified
- settings.contact_verified
- settings.floor_changed

### spaces

Capabilities to implement: 25. Events to emit: 12. Contract tests that must go green: `generated/tests/spaces/`.

Capabilities:
- follows.list (read, grant only, level view)
- follows.toggle (write, grant only, level view)
- spaces.delete (write, grant only, level manage, gate delete)
- spaces.delete_cancel (write, grant only, level manage)
- spaces.delete_due (write, grant only, level view, gate authority)
- spaces.export (write, records.export, level manage, gate send)
- spaces.export_latest (read, records.export, level manage)
- spaces.get (read, grant only, level member)
- spaces.image (read, grant only, level view)
- spaces.leave (write, grant only, level view)
- spaces.matrix (read, grant only, level view)
- spaces.mine (read, grant only, level member)
- spaces.onboarding.complete (write, grant only, level view)
- spaces.onboarding.dismiss (write, grant only, level view)
- spaces.onboarding.flow (read, grant only, level view)
- spaces.onboarding.get (read, grant only, level view)
- spaces.onboarding.mark (write, grant only, level view)
- spaces.onboarding.seen (write, grant only, level view)
- spaces.switch_address (write, server.network, level manage, gate authority)
- spaces.switcher (read, grant only, level member)
- spaces.timezone.set (write, policy.manage, level view, gate approve)
- spaces.transfer_ownership (write, grant only, level manage, gate transfer)
- spaces.update (write, policy.manage, level view, gate authority)
- stars.list (read, grant only, level view)
- stars.toggle (write, grant only, level view)

Events:
- follow.added
- follow.removed
- onboarding.dismissed
- onboarding.step_completed
- space.address_changed
- space.deleted
- space.deletion_cancelled
- space.deletion_scheduled
- space.ownership_transferred
- space.updated
- star.added
- star.removed

### state

Capabilities to implement: 15. Events to emit: 3. Contract tests that must go green: `generated/tests/state/`.

Capabilities:
- state.arrive (write, grant only, level member)
- state.counts (read, grant only, level member)
- state.forget (write, grant only, level member)
- state.gain (write, grant only, level member)
- state.get (read, grant only, level member)
- state.layout.get (read, grant only, level member)
- state.layout.set (write, grant only, level member)
- state.list (read, grant only, level member)
- state.lose (write, grant only, level member)
- state.merge (write, grant only, level member)
- state.read (write, grant only, level member)
- state.read_scope (write, grant only, level member)
- state.retract (write, grant only, level member)
- state.set (write, grant only, level member)
- state.verify (write, grant only, level member)

Events:
- state.changed
- state.layout_changed
- state.scope_read

### talk

Capabilities to implement: 14. Events to emit: 5. Contract tests that must go green: `generated/tests/talk/`.

Capabilities:
- talk.ask_key (write, grant only, level edit)
- talk.configure (write, grant only, level edit, gate authority)
- talk.connect (write, grant only, level edit, gate authority)
- talk.disconnect (write, grant only, level edit)
- talk.read_aloud (write, grant only, level member)
- talk.session (write, grant only, level edit)
- talk.session_end (write, grant only, level edit)
- talk.space.check (write, policy.manage, level edit)
- talk.space.configure (write, policy.manage, level edit, gate approve)
- talk.space.connect (write, policy.manage, level edit, gate authority)
- talk.space.disconnect (write, policy.manage, level edit, gate delete)
- talk.space.status (read, policy.manage, level view)
- talk.speak (write, grant only, level member)
- talk.status (read, grant only, level view)

Events:
- talk.configured
- talk.connected
- talk.disconnected
- talk.space_changed
- talk.space_checked

### vault

Capabilities to implement: 67. Events to emit: 21. Contract tests that must go green: `generated/tests/vault/`.

Capabilities:
- providers.add (write, grant only, level view, gate authority)
- providers.catalog (read, grant only, level view)
- providers.custom_add (write, grant only, level view, gate authority)
- providers.custom_list (read, grant only, level view)
- providers.custom_remove (write, grant only, level view, gate delete)
- providers.list (read, grant only, level view)
- providers.local_signins (read, grant only, level view)
- providers.mark_signin_needed (write, grant only, level member)
- providers.own_people (read, ai.models, level view)
- providers.remove (write, grant only, level view, gate delete)
- providers.set_keeps_nothing (write, policy.manage, level edit, gate authority)
- providers.set_space_use (write, grant only, level view, gate authority)
- providers.space_key.get (read, grant only, level member)
- providers.space_key.remove (write, policy.manage, level edit, gate delete)
- providers.space_key.rename (write, policy.manage, level edit, gate authority)
- providers.space_key.set (write, policy.manage, level edit, gate authority)
- providers.space_key.use (write, grant only, level member)
- providers.subscription_complete (write, grant only, level view, gate authority)
- providers.subscription_start (write, grant only, level view)
- providers.test (read, grant only, level view)
- providers.uses.set (write, policy.manage, level edit, gate authority)
- vault.export_env (outward, vault.export, level use, gate secret_export)
- vault.exports.link (write, grant only, level view)
- vault.exports.list (read, vault.export, level view)
- vault.exports.revoke (write, vault.export, level view)
- vault.fill (write, grant only, level use)
- vault.folders.create (write, vault.shared_create, level view, gate authority)
- vault.folders.delete (write, grant only, level manage, gate delete)
- vault.folders.list (read, grant only, level member)
- vault.folders.update (write, grant only, level manage, gate authority)
- vault.generate (read, grant only, level view)
- vault.handle.check (read, grant only, level use)
- vault.health (read, grant only, level view)
- vault.import (write, vault.shared_create, level edit, gate authority)
- vault.import_parse (read, vault.shared_create, level view)
- vault.inject_env (write, grant only, level use, gate authority)
- vault.item.delete (write, grant only, level manage, gate delete)
- vault.item.discard_new (write, grant only, level manage)
- vault.item.get (read, grant only, level use)
- vault.item.history (read, grant only, level edit)
- vault.item.mark_rotated (write, grant only, level edit)
- vault.item.move (write, grant only, level manage, gate authority)
- vault.item.put (write, vault.shared_create, level edit, gate authority)
- vault.item.restore (write, grant only, level manage, gate authority)
- vault.item.reveal (read, grant only, level view)
- vault.item.rotate_field (write, grant only, level use, gate authority)
- vault.item.update (write, grant only, level edit, gate authority)
- vault.item.usage (read, grant only, level view)
- vault.items.export_mine (outward, grant only, level view, gate secret_export)
- vault.items.list (read, grant only, level member)
- vault.items.match (read, grant only, level view)
- vault.key_expiry.sweep (write, grant only, level view)
- vault.key_used (write, grant only, level view)
- vault.leftover_keys.list (read, grant only, level view)
- vault.leftover_keys.wipe (write, grant only, level view, gate delete)
- vault.login.check (read, grant only, level view)
- vault.policy.get (read, vault.policy, level view)
- vault.policy.set (write, vault.policy, level view, gate authority)
- vault.report_scrub_miss (write, grant only, level view)
- vault.service_health (read, grant only, level view)
- vault.share (write, grant only, level view, gate access)
- vault.site_rules.list (read, grant only, level view)
- vault.site_rules.set (write, grant only, level view, gate authority)
- vault.text_check (read, grant only, level view)
- vault.unshare (write, grant only, level view, gate authority)
- vault.use (write, grant only, level use)
- vault.watch_run (write, grant only, level view)

Events:
- provider.added
- provider.keeps_nothing_changed
- provider.removed
- provider.updated
- vault.export_revoked
- vault.exported
- vault.folder_created
- vault.folder_deleted
- vault.folder_updated
- vault.imported
- vault.item_created
- vault.item_deleted
- vault.item_moved
- vault.item_restored
- vault.item_rotated
- vault.item_updated
- vault.revealed
- vault.rotation_due
- vault.scrub_miss
- vault.site_rule_changed
- vault.used

### vault-requests

Capabilities to implement: 16. Events to emit: 4. Contract tests that must go green: `generated/tests/vault-requests/`.

Capabilities:
- vault.connect (write, grant only, level view, gate authority)
- vault.connect_card.ask_admin (write, grant only, level view)
- vault.connect_card.disconnect (write, grant only, level view)
- vault.connect_card.get (read, grant only, level view)
- vault.connect_card.line (read, grant only, level view)
- vault.connect_card.may_discard (read, grant only, level view)
- vault.connect_card.options (read, grant only, level view)
- vault.connect_card.reopen (write, grant only, level view)
- vault.connect_card.submit (write, grant only, level view, gate authority)
- vault.letter_logins.save (write, grant only, level view, gate authority)
- vault.request (write, grant only, level view)
- vault.requests.cancel (write, grant only, level view)
- vault.requests.decline (write, grant only, level view)
- vault.requests.fulfil (write, grant only, level view, gate authority)
- vault.requests.get (read, grant only, level view)
- vault.requests.list (read, grant only, level view)

Events:
- vault.request_canceled
- vault.request_declined
- vault.request_fulfilled
- vault.requested
