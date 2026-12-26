# notifications.list

My notifications

| | |
|---|---|
| Module | notifications |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | view |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/notifications/list |
| MCP tool | notifications_list (meta) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  place?: "home" | "chats" | "inbox" | "records" | "files" | "apps" | "automations" | "vault" | "settings" | "console";
  level?: "interrupt" | "badge" | "digest";
  urgent?: boolean;
  unseenOnly?: boolean;
  cursor?: string;
  limit?: number;
};
```

## Output

```ts
type Out = {
  notifications: Array<{
      id: string;
      kind: "approval.requested" | "answer.requested" | "unblock.requested" | "approval.backstop" | "dm" | "mention" | "call.incoming" | "agent.blocked" | "incident.owned" | "task.assigned" | "reply.followed" | "agent.task_finished" | "digest.away" | "mention.thread" | "run.failed" | "conflict.needs_you" | "access.requested" | "access.decided" | "sync.attention" | "health.degraded" | "problem.report" | "member.joined" | "setup.used" | "member.join_requested" | "limit.hit" | "vault.rotation_due" | "vault.key_expiring" | "rule.broken" | "reply.thread" | "task.turn" | "task.returned" | "task.finished" | "task.unseen" | "task.waiting" | "task.due" | "task.reminder" | "machine.alert" | "license.reminder" | "numbers.review" | "item.shared" | "space.deletion_scheduled" | "space.deletion_cancelled" | "ci.paused" | "hook.asked";
      level: "interrupt" | "badge" | "digest";
      place: "home" | "chats" | "inbox" | "records" | "files" | "apps" | "automations" | "vault" | "settings" | "console";
      title: string;
      body?: string;
      subject?: {
        type: "space" | "record_type" | "record" | "project" | "folder" | "file" | "channel" | "thread" | "inbox" | "mailbox" | "vault_folder" | "vault_item" | "automation_group" | "automation" | "agent" | "connector" | "connection" | "site" | "form" | "kit" | "terminal" | "computer" | "task" | "run" | "number" | "domain" | "calendar" | "skill" | "post";
        id: string;
      };
      count: number;
      at: number;
      seenAt?: number;
      urgent?: boolean;
      holdKind?: "send" | "money" | "keys" | "code" | "delete" | "other";
      actions: Array<{
          label: string;
          cap: string;
        }>;
      spaceId: string;
    }>;
  next?: string;
  total?: number;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input

## Example

```json
{
  "name": "example",
  "input": {
    "cursor": "example",
    "level": "interrupt",
    "limit": 1,
    "place": "home",
    "unseenOnly": true,
    "urgent": true
  },
  "output": {
    "next": "example",
    "notifications": [
      {
        "actions": [
          {
            "cap": "example",
            "label": "example"
          }
        ],
        "at": 1760000000000,
        "body": "example",
        "count": 1,
        "holdKind": "send",
        "id": "ntf_a1b2c3",
        "kind": "approval.requested",
        "level": "interrupt",
        "place": "home",
        "seenAt": 1760000000000,
        "spaceId": "spc_a1b2c3",
        "subject": {
          "id": "rec_a1b2c3",
          "type": "space"
        },
        "title": "example",
        "urgent": true
      }
    ],
    "total": 1
  }
}
```
