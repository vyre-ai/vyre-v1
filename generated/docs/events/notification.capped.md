# notification.capped

An agent hit the interrupt cap; the notification went to the digest and the agent was told

| | |
|---|---|
| Module | notifications |
| Schema version | 1 |
| Subject | entity at /person |
| Visibility | owner |
| Label | none |
| Replay | pure |
| Automation trigger | no |
| Notification | none |
| Retention | default |

## Payload

```ts
type Payload = {
  person: string;
  agentId: string;
  kind: "approval.requested" | "answer.requested" | "unblock.requested" | "approval.backstop" | "dm" | "mention" | "call.incoming" | "agent.blocked" | "incident.owned" | "task.assigned" | "reply.followed" | "agent.task_finished" | "digest.away" | "mention.thread" | "run.failed" | "conflict.needs_you" | "access.requested" | "access.decided" | "sync.attention" | "health.degraded" | "problem.report" | "member.joined" | "setup.used" | "member.join_requested" | "limit.hit" | "vault.rotation_due" | "vault.key_expiring" | "rule.broken" | "reply.thread" | "task.turn" | "task.returned" | "task.finished" | "task.unseen" | "task.waiting" | "task.due" | "task.reminder" | "machine.alert" | "license.reminder" | "numbers.review" | "item.shared" | "space.deletion_scheduled" | "space.deletion_cancelled" | "ci.paused" | "hook.asked";
  perHour: number;
};
```
