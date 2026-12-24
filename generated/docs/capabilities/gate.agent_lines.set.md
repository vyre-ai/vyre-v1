# gate.agent_lines.set

Move one line: ask first, or do by itself (their own Always allow for 30 days, or the agent's own rule). The Gate rules apply as ever: money always asks, sending needs an admin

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
| HTTP | POST /v1/gate/agent_lines/set |
| MCP tool | none |
| CLI | none |
| Emits | gate.rule_changed |

## Input

```ts
type In = {
  agentId: string;
  act: "send" | "post" | "pay" | "delete" | "transfer" | "enroll_node" | "connection_change" | "push_protected" | "secret_export" | "site_promote" | "deploy" | "signature_send" | "spend_raise" | "signin_change" | "admit" | "authority" | "access" | "install" | "approve" | "github_approval" | "agent_erase";
  asks: boolean;
};
```

## Output

```ts
type Out = {
  line: {
    act: string;
    title: string;
    asks: boolean;
    locked?: string;
    until?: number;
    still?: string;
  };
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- permission.role_lacks_permission
- validation.bad_input
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {
    "act": "send",
    "agentId": "agt_a1b2c3",
    "asks": true
  },
  "output": {
    "line": {
      "act": "example",
      "asks": true,
      "locked": "example",
      "still": "example",
      "title": "example",
      "until": 1760000000000
    }
  }
}
```
