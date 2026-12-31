# gate.holds.list

List holds with their state, act and task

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
| HTTP | POST /v1/gate/holds/list |
| MCP tool | gate_holds_list (meta) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  states?: Array<"held" | "approved" | "denied" | "expired">;
  act?: "send" | "post" | "pay" | "delete" | "transfer" | "enroll_node" | "connection_change" | "push_protected" | "secret_export" | "site_promote" | "deploy" | "signature_send" | "spend_raise" | "signin_change" | "admit" | "authority" | "access" | "install" | "approve" | "github_approval" | "agent_erase";
  runId?: string;
  cursor?: string;
  limit?: number;
};
```

## Output

```ts
type Out = {
  holds: Array<{
      id: string;
      heldId?: string;
      act: "send" | "post" | "pay" | "delete" | "transfer" | "enroll_node" | "connection_change" | "push_protected" | "secret_export" | "site_promote" | "deploy" | "signature_send" | "spend_raise" | "signin_change" | "admit" | "authority" | "access" | "install" | "approve" | "github_approval" | "agent_erase";
      capName: string;
      taskId: string;
      runId?: string;
      principal: {
        kind: "person" | "agent" | "actor" | "service";
        id: string;
      };
      actingFor?: string;
      state: "held" | "approved" | "denied" | "expired";
      payloadHash: string;
      createdAt: number;
      expiresAt: number;
      askedBy?: {
        kind: "person" | "agent" | "actor" | "service";
        id: string;
      };
      threadId?: string;
      ended?: "yes" | "no" | "not_needed";
      endedWhy?: string;
      group?: string;
      holdSeconds?: number;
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
    "act": "send",
    "cursor": "example",
    "limit": 1,
    "runId": "run_a1b2c3",
    "states": [
      "held"
    ]
  },
  "output": {
    "holds": [
      {
        "act": "send",
        "actingFor": "example",
        "askedBy": {
          "id": "usr_a1b2c3",
          "kind": "person"
        },
        "capName": "mail.send",
        "createdAt": 1760000000000,
        "ended": "yes",
        "endedWhy": "example",
        "expiresAt": 1760000000000,
        "group": "example",
        "heldId": "example",
        "holdSeconds": 3,
        "id": "hld_a1b2c3",
        "payloadHash": "example",
        "principal": {
          "id": "usr_a1b2c3",
          "kind": "person"
        },
        "runId": "run_a1b2c3",
        "state": "held",
        "taskId": "tsk_a1b2c3",
        "threadId": "example"
      }
    ],
    "next": "example",
    "total": 1
  }
}
```
