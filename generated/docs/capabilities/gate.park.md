# gate.park

Park a call that authorize held: render the exact preview, create the Approve task, park the call (called by invoke)

| | |
|---|---|
| Module | gate |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | edit |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | key |
| Offline | online |
| Audit | always |
| Team Space only | no |
| HTTP | POST /v1/gate/park |
| MCP tool | none |
| CLI | none |
| Emits | gate.requested, gate.revised |

## Input

```ts
type In = {
  capName: string;
  capVersion: number;
  input: unknown;
  payloadHash: string;
  act: "send" | "post" | "pay" | "delete" | "transfer" | "enroll_node" | "connection_change" | "push_protected" | "secret_export" | "site_promote" | "deploy" | "signature_send" | "spend_raise" | "signin_change" | "admit" | "authority" | "access" | "install" | "approve" | "github_approval" | "agent_erase";
  principal: {
    kind: "person" | "agent" | "actor" | "service";
    id: string;
  };
  actingFor?: string;
  decisionId: string;
  runId?: string;
  threadId?: string;
  step?: {
    automationId: string;
    nodeId: string;
    defHash: string;
    ask?: boolean;
    byPerson?: boolean;
    filled?: boolean;
    chosen?: {
      agentId?: string;
      person?: string;
      threadId?: string;
      wroteOnly?: boolean;
    };
    wrote?: {
      agentId?: string;
      person?: string;
      threadId?: string;
      wroteOnly?: boolean;
    };
    once?: string;
  };
  closedWords?: boolean;
  closedFacts?: Array<string>;
  origin?: string;
  ask?: {
    by: {
      kind: "person" | "agent" | "actor" | "service";
      id: string;
    };
    what: string;
    named?: boolean;
  };
  page?: {
    name?: string;
    seenBy: Array<{
        kind: string;
        id: string;
      }>;
  };
  opens?: {
    name: string;
    seenBy: Array<{
        kind: string;
        id: string;
      }>;
  };
  changed?: boolean;
  note?: string;
  rest?: {
    person: string;
    threadId: string;
  };
  idempotencyKey: string;
};
```

## Output

```ts
type Out = {
  holdId: string;
  taskId: string;
  runId?: string;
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
    "actingFor": "example",
    "ask": {
      "by": {
        "id": "usr_a1b2c3",
        "kind": "person"
      },
      "named": true,
      "what": "example"
    },
    "capName": "mail.send",
    "capVersion": 1,
    "changed": true,
    "closedFacts": [
      "example"
    ],
    "closedWords": true,
    "decisionId": "example",
    "idempotencyKey": "idem_1",
    "input": {},
    "note": "example",
    "opens": {
      "name": "example",
      "seenBy": [
        {
          "id": "example",
          "kind": "example"
        }
      ]
    },
    "origin": "example",
    "page": {
      "name": "example",
      "seenBy": [
        {
          "id": "example",
          "kind": "example"
        }
      ]
    },
    "payloadHash": "example",
    "principal": {
      "id": "usr_a1b2c3",
      "kind": "person"
    },
    "rest": {
      "person": "example",
      "threadId": "thr_a1b2c3"
    },
    "runId": "run_a1b2c3",
    "step": {
      "ask": true,
      "automationId": "aut_a1b2c3",
      "byPerson": true,
      "chosen": {
        "agentId": "example",
        "person": "example",
        "threadId": "example",
        "wroteOnly": true
      },
      "defHash": "example",
      "filled": true,
      "nodeId": "example",
      "once": "example",
      "wrote": {
        "agentId": "example",
        "person": "example",
        "threadId": "example",
        "wroteOnly": true
      }
    },
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "holdId": "hld_a1b2c3",
    "runId": "run_a1b2c3",
    "taskId": "tsk_a1b2c3"
  }
}
```
