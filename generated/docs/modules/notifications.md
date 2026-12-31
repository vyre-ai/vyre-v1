# Notifications (notifications)

Lane L6. Kind module. Version 0.1.0.

Requires: chat, ci, hooks, machines, members, runs, spaces, tasks, vault.

## Capabilities (26)

- [notifications.act](../capabilities/notifications.act.md): Press a notification button without opening it: Allow approves and Don't allow rejects its request, as me. A button that needs words or a screen is refused
- [notifications.away.clear](../capabilities/notifications.away.clear.md): I'm Back: end away and return what waited
- [notifications.away.get](../capabilities/notifications.away.get.md): Am I away, until when, and who holds my approvals
- [notifications.away.set](../capabilities/notifications.away.set.md): Set myself away, to a time or open ended; approvals go to a person, role or no one; calls only interrupt
- [notifications.away.who](../capabilities/notifications.away.who.md): Who in the Space is away right now and until when (what a teammate sees as a steady away dot); never the delegate
- [notifications.counts](../capabilities/notifications.counts.md): Counts for the rail (Needs you and direct conversations only) and a quiet dot per other place
- [notifications.delegate.get](../capabilities/notifications.delegate.get.md): Who approves when I cannot, and next after them
- [notifications.delegate.resolve](../capabilities/notifications.delegate.resolve.md): Walk a person's delegate chain for an item and return the first holder who can act on it (access evaluated for each)
- [notifications.delegate.set](../capabilities/notifications.delegate.set.md): Set who approves when I cannot; a delegate never gains access
- [notifications.digest.collect](../capabilities/notifications.digest.collect.md): Gather digest-level items for a person and period (input to the While you were away digest)
- [notifications.kind.set_level](../capabilities/notifications.kind.set_level.md): Set how one notification kind reaches me: level, and desktop, phone or email. Give a level, channels or both; channels alone set the level (desktop or phone: interrupt, else badge). Approval reminders and owned incidents always Interrupt
- [notifications.kinds.list](../capabilities/notifications.kinds.list.md): Notification kinds with level and place
- [notifications.list](../capabilities/notifications.list.md): My notifications
- [notifications.mark_seen](../capabilities/notifications.mark_seen.md): Mark notifications seen by ids or for a whole place
- [notifications.mute.clear](../capabilities/notifications.mute.clear.md): End a mute
- [notifications.mute.list](../capabilities/notifications.mute.list.md): My active mutes
- [notifications.mute.set](../capabilities/notifications.mute.set.md): Mute a sender, channel, record or thread (default one hour)
- [notifications.push.register](../capabilities/notifications.push.register.md): Register this device push token for the person
- [notifications.push.server](../capabilities/notifications.push.server.md): Where a phone gets its ticket
- [notifications.push.unregister](../capabilities/notifications.push.unregister.md): Remove this device push token
- [notifications.rules.get](../capabilities/notifications.rules.get.md): My notification settings: working hours, email backstop, muted agents, channels and records
- [notifications.rules.set](../capabilities/notifications.rules.set.md): Change my notification settings
- [notifications.send](../capabilities/notifications.send.md): Notify a person of a kind; collapses repeats, respects hours, mutes and away, caps agent interrupts, one device at a time
- [notifications.unseen_by_thread](../capabilities/notifications.unseen_by_thread.md): My unseen mentions per chat or channel, for the sidebar's mention badge; only my own, newest first, at most 500 threads
- [notifications.urgent_words.get](../capabilities/notifications.urgent_words.get.md): The words I said are urgent: a notification from someone or something named by one reaches my phone while I am away
- [notifications.urgent_words.set](../capabilities/notifications.urgent_words.set.md): Set the words I say are urgent ("Tidewater"), at most 20; urgent is otherwise decided by code (L58), never by a model or a sender

## Events (10)

- [away.cleared](../events/away.cleared.md): A person is back; what waited is summarised
- [away.set](../events/away.set.md): A person set themselves away, until a time or with no end, with an approvals delegate or none
- [notification.capped](../events/notification.capped.md): An agent hit the interrupt cap; the notification went to the digest and the agent was told
- [notification.delegate_changed](../events/notification.delegate_changed.md): A standing approvals delegate chain changed
- [notification.delivered](../events/notification.delivered.md): A notification was delivered to a person at its level
- [notification.muted](../events/notification.muted.md): A sender, channel or record was muted for a time
- [notification.push_registered](../events/notification.push_registered.md): A device registered a push token (token value not in the event)
- [notification.rules_changed](../events/notification.rules_changed.md): Notification settings changed (hours, backstop, mutes)
- [notification.seen](../events/notification.seen.md): Notifications were marked seen
- [notification.unmuted](../events/notification.unmuted.md): A mute ended or was cleared
