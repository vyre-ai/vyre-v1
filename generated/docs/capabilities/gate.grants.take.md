# gate.grants.take

System: does a grant cover this call? Asked by the Gate hook at act time, it spends a single-use grant; only the server may call it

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
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/gate/grants/take |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  act: "send" | "post" | "pay" | "delete" | "transfer" | "enroll_node" | "connection_change" | "push_protected" | "secret_export" | "site_promote" | "deploy" | "signature_send" | "spend_raise" | "signin_change" | "admit" | "authority" | "access" | "install" | "approve" | "github_approval" | "agent_erase";
  targets: Array<string>;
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
  unknown?: boolean;
  peek?: boolean;
  turn?: {
    person: string;
    threads: Array<string>;
  };
  unmarked?: boolean;
  never?: {
    person: string;
    threads: Array<string>;
  };
  change?: {
    person: string;
    threads: Array<string>;
  };
  always?: {
    person: string;
    agentId: string;
    threads: Array<string>;
    cap: string;
    scope?: string;
    plain?: boolean;
    sender?: string;
    from?: string;
    opens?: Array<string>;
  };
  outside?: {
    threads: Array<string>;
  };
  bin?: {
    person: string;
    threadId: string;
    from: string;
    target: string;
  };
};
```

## Output

```ts
type Out = {
  granted: boolean;
  spent?: Array<string>;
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
    "always": {
      "agentId": "example",
      "cap": "example",
      "from": "example",
      "opens": [
        "example"
      ],
      "person": "example",
      "plain": true,
      "scope": "example",
      "sender": "example",
      "threads": [
        "thr_a1b2c3"
      ]
    },
    "bin": {
      "from": "thr_a1b2c3",
      "person": "example",
      "target": "example",
      "threadId": "thr_a1b2c3"
    },
    "change": {
      "person": "example",
      "threads": [
        "thr_a1b2c3"
      ]
    },
    "never": {
      "person": "example",
      "threads": [
        "thr_a1b2c3"
      ]
    },
    "outside": {
      "threads": [
        "thr_a1b2c3"
      ]
    },
    "peek": true,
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
    "targets": [
      "example"
    ],
    "turn": {
      "person": "example",
      "threads": [
        "thr_a1b2c3"
      ]
    },
    "unknown": true,
    "unmarked": true
  },
  "output": {
    "granted": true,
    "spent": [
      "example"
    ]
  }
}
```
