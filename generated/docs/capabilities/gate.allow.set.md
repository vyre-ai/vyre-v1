# gate.allow.set

Always allow: a rule the Gate reads, for one agent, one chat, one project or everywhere, one act and one target. It holds until it is taken back, unless days are named. Local changes are a person's to allow; an outward act needs an admin; money is never allowed this way

| | |
|---|---|
| Module | gate |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | view |
| Risk | medium |
| Resource | space |
| Gate | authority (rules) when gate.by_actor(input) |
| Idempotency | natural |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/gate/allow/set |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  act: "send" | "post" | "pay" | "delete" | "transfer" | "enroll_node" | "connection_change" | "push_protected" | "secret_export" | "site_promote" | "deploy" | "signature_send" | "spend_raise" | "signin_change" | "admit" | "authority" | "access" | "install" | "approve" | "github_approval" | "agent_erase";
  target: string;
  agentId?: string;
  threadId?: string;
  projectId?: string;
  everywhere?: boolean;
  days?: number;
  recipient?: boolean;
  keepAsking?: boolean;
  sender?: string;
};
```

## Output

```ts
type Out = {
  rule?: {
    id: string;
    kind: "standing" | "always" | "goal";
    act: "send" | "post" | "pay" | "delete" | "transfer" | "enroll_node" | "connection_change" | "push_protected" | "secret_export" | "site_promote" | "deploy" | "signature_send" | "spend_raise" | "signin_change" | "admit" | "authority" | "access" | "install" | "approve" | "github_approval" | "agent_erase";
    target: string;
    agentId?: string;
    threadId?: string;
    projectId?: string;
    automationId?: string;
    stepId?: string;
    goalId?: string;
    expiresAt?: number;
    broad?: boolean;
  };
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- permission.role_lacks_permission
- validation.bad_input

## Example

```json
{
  "name": "example",
  "input": {
    "act": "send",
    "agentId": "agt_a1b2c3",
    "days": 1,
    "everywhere": true,
    "keepAsking": true,
    "projectId": "prj_a1b2c3",
    "recipient": true,
    "sender": "example",
    "target": "example",
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "rule": {
      "act": "send",
      "agentId": "agt_a1b2c3",
      "automationId": "aut_a1b2c3",
      "broad": true,
      "expiresAt": 1760000000000,
      "goalId": "gol_a1b2c3",
      "id": "example",
      "kind": "standing",
      "projectId": "prj_a1b2c3",
      "stepId": "example",
      "target": "example",
      "threadId": "thr_a1b2c3"
    }
  }
}
```
