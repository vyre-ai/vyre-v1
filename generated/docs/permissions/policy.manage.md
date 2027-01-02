# policy.manage

Manage sign-in rules, keep and delete, and erase a person

Area: space. Risk: high. Applies to: space.

| Role | Default |
|---|---|
| owner | on |
| admin | on |
| developer | off |
| member | off |
| guest | off |

## Capabilities that need it

- access.labels.set
- access.policies.list
- access.policies.reset
- access.policies.set
- channels.erase
- chat.transcript.purge
- computers.internet.off
- computers.internet.set
- computers.internet.test
- engine.use_policy.export
- files.versions_purge
- gate.keys.list
- gate.keys.release
- gate.rules.set
- git.protect
- governance.erase.apply
- governance.erase.find
- governance.erase.list
- governance.jobs.list
- governance.jobs.run_now
- governance.retention.get
- governance.retention.reset
- governance.retention.set
- governance.tombstones.list
- inbox.item.erase
- logs.purge
- logs.settings_set
- mail.message.erase
- members.second_factor.report
- members.sign_in_github.clear
- members.sign_in_github.get
- members.sign_in_github.set
- members.sign_in_policy.get
- members.sign_in_policy.set
- members.sso.list
- members.sso.remove
- members.sso.set
- members.sso.test
- memory.notes.erase
- plugins.connections.policy_set
- providers.set_keeps_nothing
- providers.space_key.remove
- providers.space_key.rename
- providers.space_key.set
- providers.uses.set
- records.purge
- records.purge_trashed
- reports.policy_get
- reports.policy_set
- runs.erase
- runs.purge
- settings.floor_set
- settings.reset_space
- settings.set_space
- spaces.timezone.set
- spaces.update
- talk.space.check
- talk.space.configure
- talk.space.connect
- talk.space.disconnect
- talk.space.status
- telephony.call.erase
- telephony.sms.erase
- threads.erase
