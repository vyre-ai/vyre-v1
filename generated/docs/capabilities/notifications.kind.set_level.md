# notifications.kind.set_level

Set how one notification kind reaches me: level, and desktop, phone or email. Give a level, channels or both; channels alone set the level (desktop or phone: interrupt, else badge). Approval reminders and owned incidents always Interrupt

| | |
|---|---|
| Module | notifications |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | use |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | queue |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/notifications/kind/set_level |
| MCP tool | notifications_kind_set_level (meta) |
| CLI | none |
| Emits | notification.rules_changed |

## Input

```ts
type In = {
  kind: "approval.requested" | "answer.requested" | "unblock.requested" | "approval.backstop" | "dm" | "mention" | "call.incoming" | "agent.blocked" | "incident.owned" | "task.assigned" | "reply.followed" | "agent.task_finished" | "digest.away" | "mention.thread" | "run.failed" | "conflict.needs_you" | "access.requested" | "access.decided" | "sync.attention" | "health.degraded" | "problem.report" | "member.joined" | "setup.used" | "member.join_requested" | "limit.hit" | "vault.rotation_due" | "vault.key_expiring" | "rule.broken" | "reply.thread" | "task.turn" | "task.returned" | "task.finished" | "task.unseen" | "task.waiting" | "task.due" | "task.reminder" | "machine.alert" | "license.reminder" | "numbers.review" | "item.shared" | "space.deletion_scheduled" | "space.deletion_cancelled" | "ci.paused" | "hook.asked";
  level?: "interrupt" | "badge" | "digest";
  channels?: Array<"desktop" | "phone" | "email">;
};
```

## Output

```ts
type Out = {
  kind: "approval.requested" | "answer.requested" | "unblock.requested" | "approval.backstop" | "dm" | "mention" | "call.incoming" | "agent.blocked" | "incident.owned" | "task.assigned" | "reply.followed" | "agent.task_finished" | "digest.away" | "mention.thread" | "run.failed" | "conflict.needs_you" | "access.requested" | "access.decided" | "sync.attention" | "health.degraded" | "problem.report" | "member.joined" | "setup.used" | "member.join_requested" | "limit.hit" | "vault.rotation_due" | "vault.key_expiring" | "rule.broken" | "reply.thread" | "task.turn" | "task.returned" | "task.finished" | "task.unseen" | "task.waiting" | "task.due" | "task.reminder" | "machine.alert" | "license.reminder" | "numbers.review" | "item.shared" | "space.deletion_scheduled" | "space.deletion_cancelled" | "ci.paused" | "hook.asked";
  level: "interrupt" | "badge" | "digest";
  channels: Array<"desktop" | "phone" | "email">;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {
    "channels": [
      "desktop"
    ],
    "kind": "approval.requested",
    "level": "interrupt"
  },
  "output": {
    "channels": [
      "desktop"
    ],
    "kind": "approval.requested",
    "level": "interrupt"
  }
}
```
