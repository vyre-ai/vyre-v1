# Server updates (updates)

Lane L7b. Kind module. Version 0.1.0.

Requires: nothing.

## Capabilities (9)

- [updates.app_compat](../capabilities/updates.app_compat.md): App versions supported (within 2 minor); older apps read-only
- [updates.apply](../capabilities/updates.apply.md): Update the server: backup first, apply, health check, roll back on failure
- [updates.channel_set](../capabilities/updates.channel_set.md): Choose the update channel
- [updates.check](../capabilities/updates.check.md): Check for a newer version
- [updates.health](../capabilities/updates.health.md): Pending security update or failed update
- [updates.history](../capabilities/updates.history.md): Past updates and results
- [updates.rollback](../capabilities/updates.rollback.md): Roll back to the previous server version
- [updates.status](../capabilities/updates.status.md): Version, channel, newer version, last update
- [updates.whats_new](../capabilities/updates.whats_new.md): What is new in Vyre

## Events (4)

- [update.completed](../events/update.completed.md): A server update finished
- [update.failed](../events/update.failed.md): A server update failed and the server rolled back
- [update.rolled_back](../events/update.rolled_back.md): The server rolled back to a previous version
- [update.started](../events/update.started.md): A server update began (backup taken first)
