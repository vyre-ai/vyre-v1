# gate.expired

A hold timed out: dropped or escalated to a delegate or role

| | |
|---|---|
| Module | gate |
| Schema version | 1 |
| Subject | task at /taskId |
| Visibility | participants |
| Label | subject |
| Replay | pure |
| Automation trigger | A gated act expires |
| Notification | none |
| Retention | audit |

## Payload

```ts
type Payload = {
  holdId: string;
  act: "send" | "post" | "pay" | "delete" | "transfer" | "enroll_node" | "connection_change" | "push_protected" | "secret_export" | "site_promote" | "deploy" | "signature_send" | "spend_raise" | "signin_change" | "admit" | "authority" | "access" | "install" | "approve" | "github_approval" | "agent_erase";
  taskId: string;
  outcome: "dropped" | "escalated";
  escalatedTo?: string;
  askedBy?: {
    kind: "person" | "agent" | "actor" | "service";
    id: string;
  };
};
```
