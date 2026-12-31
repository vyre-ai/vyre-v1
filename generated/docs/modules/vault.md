# Vault (vault)

Lane L7a. Kind module. Version 0.1.0.

Requires: access.

## Capabilities (67)

- [providers.add](../capabilities/providers.add.md): Connect a provider with a pasted API key (stored once, used by handle) or a local model address
- [providers.catalog](../capabilities/providers.catalog.md): The provider gallery from the definition files: name, logo, connection kinds, model list source, engine
- [providers.custom_add](../capabilities/providers.custom_add.md): Register an OpenAI-compatible endpoint (a gateway, vLLM, LiteLLM, a hosted model) by base address and connect it with my key, held in the Vault by handle
- [providers.custom_list](../capabilities/providers.custom_list.md): The custom OpenAI-compatible endpoints this Space registered
- [providers.custom_remove](../capabilities/providers.custom_remove.md): Remove a custom endpoint I registered, and my connections to it
- [providers.list](../capabilities/providers.list.md): My connected AI providers: logo, how connected, Mine or Shared, agents using it, this month's usage
- [providers.local_signins](../capabilities/providers.local_signins.md): Which Claude Code and Codex sign-in files are on the Space computer: yes or no each, unopened, never a path or account name. The AI card shows its "on this computer" rows only for a yes.
- [providers.mark_signin_needed](../capabilities/providers.mark_signin_needed.md): System: the engine found a sign-in missing or refused when a turn ran on this account; the account reads "Sign in again" in Settings until it is signed in (a person's own account only; an API key is never marked here)
- [providers.own_people](../capabilities/providers.own_people.md): Who runs on their own AI sign-ins: the people with a Mine provider and how many each, for the AI accounts switch (never an account name or a value)
- [providers.remove](../capabilities/providers.remove.md): Remove a provider and its key or sign-in
- [providers.set_keeps_nothing](../capabilities/providers.set_keeps_nothing.md): An owner or admin says an AI account shared with the Space keeps nothing of what it is sent. Restricted data may only go to accounts that do. A local model always does
- [providers.set_space_use](../capabilities/providers.set_space_use.md): Let the Space run work on my subscription, or stop it (stopping ends my sandbox)
- [providers.space_key.get](../capabilities/providers.space_key.get.md): The Space AI key for the Space: whether one is set, its provider and the models it unlocks (read live from the provider and kept for a while). Never the key
- [providers.space_key.remove](../capabilities/providers.space_key.remove.md): Remove the Space AI key; people with their own accounts keep working
- [providers.space_key.rename](../capabilities/providers.space_key.rename.md): An owner or admin renames the Space AI key account; the key itself stays
- [providers.space_key.set](../capabilities/providers.space_key.set.md): An owner or admin sets or replaces the Space AI key: it is checked with the provider at once (its model list), then kept in a Restricted Shared folder. A person does this, or their outside agent under the setup grant; never an agent on its own
- [providers.space_key.use](../capabilities/providers.space_key.use.md): System: the engine asks to run one turn on the Space AI key for the person it acts for. Answers the handle, never the value; each use is an audit row
- [providers.subscription_complete](../capabilities/providers.subscription_complete.md): Finish a subscription sign-in. Pass the pasted code where the provider shows one; call again until it answers a provider (waiting means the person has not approved yet). The credential goes straight into a Mine item of kind ai_subscription and is never returned.
- [providers.subscription_start](../capabilities/providers.subscription_start.md): Start a subscription sign-in (Claude, ChatGPT through Codex, Grok): the server starts the provider's own sign-in and answers its link, and the code to type where the provider shows one. A person does this, never an agent.
- [providers.test](../capabilities/providers.test.md): Test a provider connection and list the models it offers
- [providers.uses.set](../capabilities/providers.uses.set.md): An owner or admin makes a shared provider a Space AI account: what it may pay for (team chats, automations, goals, agent work) and an optional monthly spend cap. The engine picks the cheapest Space account that fits a turn and is not capped
- [vault.export_env](../capabilities/vault.export_env.md): Export a folder as a .env file: one pull link that expires after 1 hour, 1 day or 7 days; never for Restricted items; the folder owner is notified
- [vault.exports.link](../capabilities/vault.exports.link.md): Get the download link of your own open export; the link you had before stops working
- [vault.exports.list](../capabilities/vault.exports.list.md): Export pull links that are still open
- [vault.exports.revoke](../capabilities/vault.exports.revoke.md): Close an export pull link early
- [vault.fill](../capabilities/vault.fill.md): Fill a handle into a process at the last moment (env, request header, browser field, terminal) and scrub it from the output; the value stays in the filler
- [vault.folders.create](../capabilities/vault.folders.create.md): Make a vault folder (Mine, or Shared when the person may create shared items)
- [vault.folders.delete](../capabilities/vault.folders.delete.md): Delete an empty vault folder
- [vault.folders.list](../capabilities/vault.folders.list.md): Vault folders with counts and my level
- [vault.folders.update](../capabilities/vault.folders.update.md): Rename a vault folder or set Who can export for it
- [vault.generate](../capabilities/vault.generate.md): Make a password, passphrase or token; the result is a fresh value that is not stored
- [vault.handle.check](../capabilities/vault.handle.check.md): Is this an item the caller may use, and does it allow hosts a sandbox may send it to? Nothing is recorded as a use
- [vault.health](../capabilities/vault.health.md): Team health: weak, reused, stale and rotation-due items (ids and issues only; breach checks come later)
- [vault.import](../capabilities/vault.import.md): Import items in one step into a folder; the file is deleted afterwards
- [vault.import_parse](../capabilities/vault.import_parse.md): Preview an import file from 1Password, Bitwarden, LastPass or Chrome: names, kinds, field keys and duplicates (values are not echoed)
- [vault.inject_env](../capabilities/vault.inject_env.md): Inject a folder into one child process environment (vyre run --env folder -- command); returns key names only
- [vault.item.delete](../capabilities/vault.item.delete.md): Move an item to Trash
- [vault.item.discard_new](../capabilities/vault.item.discard_new.md): Take back the key a connect card saved and could not connect: erased for good, from the Vault and from Trash. Only a person's own, only the one key that request saved, only while nothing has used it
- [vault.item.get](../capabilities/vault.item.get.md): One item: metadata and field keys, never values
- [vault.item.history](../capabilities/vault.item.history.md): Every use, reveal, edit and share of an item (never values)
- [vault.item.mark_rotated](../capabilities/vault.item.mark_rotated.md): Record that the secret was rotated and restart its reminder
- [vault.item.move](../capabilities/vault.item.move.md): Move an item to another folder; crossing Mine and Shared re-encrypts it
- [vault.item.put](../capabilities/vault.item.put.md): Add an item: a name plus KEY=value fields (a pasted .env or an app template becomes fields on the client)
- [vault.item.restore](../capabilities/vault.item.restore.md): Bring an item back from Trash
- [vault.item.reveal](../capabilities/vault.item.reveal.md): Show the values of an item to a person at View level (asked once, logged per actor)
- [vault.item.rotate_field](../capabilities/vault.item.rotate_field.md): A connection's own housekeeping: put the new value an app handed back (a rotated refresh token) into one existing secret field of an item the connection holds. Needs use, not edit
- [vault.item.update](../capabilities/vault.item.update.md): Change fields or settings of an item: set and remove fields, Space only lock, inject into deployments, rotation reminder
- [vault.item.usage](../capabilities/vault.item.usage.md): Who used a key or sign-in and how much: turns and tokens per agent and per person, and the total, from the turns the engine metered on the item; a person sees their own turns, a manager of AI spend all of them
- [vault.items.export_mine](../capabilities/vault.items.export_mine.md): A person exports their own Mine items (also for 30 days after removal); one pull link, audited
- [vault.items.list](../capabilities/vault.items.list.md): List items (names and metadata only, never values) by section, folder, kind or text
- [vault.items.match](../capabilities/vault.items.match.md): Items that fit a website address (the Chrome extension offers them to fill)
- [vault.key_expiry.sweep](../capabilities/vault.key_expiry.sweep.md): System: tell the owner of each key whose time ends within 24 hours, once per item per day (name and time, never a value); arms itself again each hour
- [vault.key_used](../capabilities/vault.key_used.md): System: the sandbox's proxy filled or withheld a key for a request (item, host, method; never a value, a path or a placeholder)
- [vault.leftover_keys.list](../capabilities/vault.leftover_keys.list.md): Keys of the caller's own removed AI accounts that are still stored and that nothing uses. A person only, never a value
- [vault.leftover_keys.wipe](../capabilities/vault.leftover_keys.wipe.md): Erase the stored keys of removed AI accounts that the person was shown and pressed for. Refused whole if any of them is in use. Never an agent
- [vault.login.check](../capabilities/vault.login.check.md): Is a submitted login already saved? Compared inside the Vault: known, changed or new
- [vault.policy.get](../capabilities/vault.policy.get.md): The Space vault policy: who may export, longest pull link, Restricted never exported, reveal reasons
- [vault.policy.set](../capabilities/vault.policy.set.md): Set the Space vault policy
- [vault.report_scrub_miss](../capabilities/vault.report_scrub_miss.md): System: the filler reports a value it could not scrub from an output stream
- [vault.service_health](../capabilities/vault.service_health.md): Health probe: the vault service answers and its key handle is loaded
- [vault.share](../capabilities/vault.share.md): Share an item or folder with a person, group, agent or automation at Use, View, Edit or Manage; subscription sign-ins are never shareable
- [vault.site_rules.list](../capabilities/vault.site_rules.list.md): Sites where I never fill and never get offered to save a login in this Space (Never Fill on This Site)
- [vault.site_rules.set](../capabilities/vault.site_rules.set.md): Set or clear the never-fill and never-save rule for one site; personal, follows the extension in this Space
- [vault.text_check](../capabilities/vault.text_check.md): Which of my own Mine items have a value in this text: their handles, never a value
- [vault.unshare](../capabilities/vault.unshare.md): Stop sharing an item or folder with someone
- [vault.use](../capabilities/vault.use.md): Ask for an item by name: returns a handle like #Dana_Lawmatics and the field names, never values
- [vault.watch_run](../capabilities/vault.watch_run.md): System: the sandbox's sweep keeps, lists and drops the paid runs it is still asking after (run id, item, key handle, chat; never a value)

## Events (21)

- [provider.added](../events/provider.added.md): An AI provider was connected (subscription, key or local model)
- [provider.keeps_nothing_changed](../events/provider.keeps_nothing_changed.md): An owner or admin marked an AI account as keeping nothing, or took the mark off
- [provider.removed](../events/provider.removed.md): An AI provider was removed
- [provider.updated](../events/provider.updated.md): A provider changed (Space may use it, sign-in state)
- [vault.export_revoked](../events/vault.export_revoked.md): An export pull link was revoked before it expired
- [vault.exported](../events/vault.exported.md): A .env file was made from a folder; the folder owner is notified
- [vault.folder_created](../events/vault.folder_created.md): A vault folder was made
- [vault.folder_deleted](../events/vault.folder_deleted.md): A vault folder was deleted
- [vault.folder_updated](../events/vault.folder_updated.md): A vault folder was renamed or its Who can export rule changed
- [vault.imported](../events/vault.imported.md): Items came in from another password manager (counts only)
- [vault.item_created](../events/vault.item_created.md): An item was added
- [vault.item_deleted](../events/vault.item_deleted.md): An item moved to Trash
- [vault.item_moved](../events/vault.item_moved.md): An item moved to another folder (re-encrypted when it crosses Mine and Shared)
- [vault.item_restored](../events/vault.item_restored.md): An item came back from Trash
- [vault.item_rotated](../events/vault.item_rotated.md): An item was marked rotated
- [vault.item_updated](../events/vault.item_updated.md): Fields or settings of an item changed (field keys only)
- [vault.revealed](../events/vault.revealed.md): A value was shown to a person at View level (audited per actor)
- [vault.rotation_due](../events/vault.rotation_due.md): An item reached its rotation reminder date (ids only); the owner gets a Badge notification
- [vault.scrub_miss](../events/vault.scrub_miss.md): The output scrubber failed to remove a value from a stream (value not recorded)
- [vault.site_rule_changed](../events/vault.site_rule_changed.md): A person set or cleared the never-fill or never-save rule for one site (host only)
- [vault.used](../events/vault.used.md): An item was used by handle; the value was filled and scrubbed (no value in the event)
