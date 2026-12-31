# gate.allow.used

What ran without asking under your Always allow rules, newest first; in one chat when it is named

| | |
|---|---|
| Module | gate |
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
| HTTP | POST /v1/gate/allow/used |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  threadId?: string;
};
```

## Output

```ts
type Out = {
  used: Array<{
      ruleId: string;
      agentId: string;
      threadId?: string;
      act: "send" | "post" | "pay" | "delete" | "transfer" | "enroll_node" | "connection_change" | "push_protected" | "secret_export" | "site_promote" | "deploy" | "signature_send" | "spend_raise" | "signin_change" | "admit" | "authority" | "access" | "install" | "approve" | "github_approval" | "agent_erase";
      cap: string;
      target?: string;
      usedAt: number;
    }>;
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
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "used": [
      {
        "act": "send",
        "agentId": "agt_a1b2c3",
        "cap": "example",
        "ruleId": "example",
        "target": "example",
        "threadId": "thr_a1b2c3",
        "usedAt": 1760000000000
      }
    ]
  }
}
```
