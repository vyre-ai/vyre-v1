# gate.rule_changed

A Gate rule changed (Space default, owner floor or per-agent override)

| | |
|---|---|
| Module | gate |
| Schema version | 1 |
| Subject | entity at /act |
| Visibility | space |
| Label | none |
| Replay | pure |
| Automation trigger | no |
| Notification | none |
| Retention | audit |

## Payload

```ts
type Payload = {
  act: "send" | "post" | "pay" | "delete" | "transfer" | "enroll_node" | "connection_change" | "push_protected" | "secret_export" | "site_promote" | "deploy" | "signature_send" | "spend_raise" | "signin_change" | "admit" | "authority" | "access" | "install" | "approve" | "github_approval" | "agent_erase";
  scope: "space" | "floor" | "agent";
  agentId?: string;
  by: string;
};
```
