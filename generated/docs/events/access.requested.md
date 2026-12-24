# access.requested

Someone asked for access to a resource

| | |
|---|---|
| Module | access |
| Schema version | 1 |
| Subject | entity at /requestId |
| Visibility | space |
| Label | none |
| Replay | pure |
| Automation trigger | Someone asks for access |
| Notification | access.requested |
| Retention | default |

## Payload

```ts
type Payload = {
  requestId: string;
  resource: {
    type: "space" | "record_type" | "record" | "project" | "folder" | "file" | "channel" | "thread" | "inbox" | "mailbox" | "vault_folder" | "vault_item" | "automation_group" | "automation" | "agent" | "connector" | "connection" | "site" | "form" | "kit" | "terminal" | "computer" | "task" | "run" | "number" | "domain" | "calendar" | "skill";
    id: string;
  };
  level: "view" | "use" | "edit" | "manage";
  requester: string;
  taskId: string;
  threadId?: string;
  agentId?: string;
};
```
