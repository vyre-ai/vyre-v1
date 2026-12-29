# engine.work.view

The work beside a chat, in one read: who is at work and how each one stands, what is still missing, the plan and the measured numbers, now or at a past moment. `done` is true only when nothing is open, nothing failed or was stopped, and every source could be read

| | |
|---|---|
| Module | engine |
| Version | 1 (since 1.0.0) |
| Effects | read |
| Permission | grant only |
| Grant level | view |
| Risk | low |
| Resource | thread (/threadId) |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/engine/work/view |
| MCP tool | none |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  threadId: string;
  at?: number;
};
```

## Output

```ts
type Out = {
  at: number;
  now: boolean;
  startedAt?: number;
  done: boolean;
  missing: Array<{
      kind: "question" | "asked" | "step" | "working" | "waiting" | "failed" | "stopped" | "unknown";
      rowId?: string;
      agentId?: string;
      text?: string;
      messageId?: string;
      blockId?: string;
      taskId?: string;
    }>;
  rows: Array<{
      kind: "agent" | "teammate" | "helper" | "command";
      id: string;
      agentId?: string;
      name: string;
      state: "working" | "needs_you" | "waiting" | "failed" | "stopped" | "done";
      step?: string;
      count?: {
        done: number;
        total: number;
      };
      startedAt: number;
      endedAt?: number;
      tokensIn?: number;
      tokensOut?: number;
      costMicros?: number;
      waitsFor?: {
        kind: "signin" | "answer" | "approval";
        site?: string;
      };
      answer?: {
        workedMs: number;
        tokensIn?: number;
        tokensOut?: number;
        cachedIn?: number;
        costMicros?: number;
      };
    }>;
  moreRows?: number;
  top?: {
    agentId: string;
    name: string;
    state: "working" | "needs_you" | "waiting" | "failed" | "stopped" | "done";
    step?: string;
  };
  plan: Array<{
      agentId: string;
      steps: Array<{
          text: string;
          state: "open" | "done" | "waiting";
        }>;
    }>;
  numbers?: {
    agents: Array<{
        agentId: string;
        speed?: number;
        context?: {
          used: number;
          window: number;
          approximate?: boolean;
        };
        model?: string;
        firstWordMs?: number;
        contextTrail?: Array<number>;
      }>;
    speeds?: Array<number>;
    accounts: Array<{
        name: string;
        provider: string;
        agentIds: Array<string>;
        session?: {
          pct: number;
          resetsAt?: number;
        };
        week?: {
          pct: number;
          resetsAt?: number;
        };
        costMicros?: number;
      }>;
    othersBusy: Array<string>;
    computers: Array<{
        machineId: string;
        name: string;
        cpuPct: number;
        memUsedBytes: number;
        memBytes: number;
        diskPct?: number;
        cpuTrail?: Array<number>;
      }>;
  };
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input
- validation.not_found

## Example

```json
{
  "name": "example",
  "input": {
    "at": 1760000000000,
    "threadId": "thr_a1b2c3"
  },
  "output": {
    "at": 1760000000000,
    "done": true,
    "missing": [
      {
        "agentId": "agt_a1b2c3",
        "blockId": "example",
        "kind": "question",
        "messageId": "msg_a1b2c3",
        "rowId": "example",
        "taskId": "tsk_a1b2c3",
        "text": "example"
      }
    ],
    "moreRows": 1,
    "now": true,
    "numbers": {
      "accounts": [
        {
          "agentIds": [
            "agt_a1b2c3"
          ],
          "costMicros": 1,
          "name": "example",
          "provider": "example",
          "session": {
            "pct": 1,
            "resetsAt": 1760000000000
          },
          "week": {
            "pct": 1,
            "resetsAt": 1760000000000
          }
        }
      ],
      "agents": [
        {
          "agentId": "agt_a1b2c3",
          "context": {
            "approximate": true,
            "used": 1,
            "window": 1
          },
          "contextTrail": [
            1
          ],
          "firstWordMs": 1,
          "model": "example",
          "speed": 1
        }
      ],
      "computers": [
        {
          "cpuPct": 1,
          "cpuTrail": [
            1
          ],
          "diskPct": 1,
          "machineId": "example",
          "memBytes": 1,
          "memUsedBytes": 1,
          "name": "example"
        }
      ],
      "othersBusy": [
        "agt_a1b2c3"
      ],
      "speeds": [
        1
      ]
    },
    "plan": [
      {
        "agentId": "agt_a1b2c3",
        "steps": [
          {
            "state": "open",
            "text": "example"
          }
        ]
      }
    ],
    "rows": [
      {
        "agentId": "agt_a1b2c3",
        "answer": {
          "cachedIn": 1,
          "costMicros": 1,
          "tokensIn": 1,
          "tokensOut": 1,
          "workedMs": 1
        },
        "costMicros": 1,
        "count": {
          "done": 1,
          "total": 1
        },
        "endedAt": 1760000000000,
        "id": "example",
        "kind": "agent",
        "name": "example",
        "startedAt": 1760000000000,
        "state": "working",
        "step": "example",
        "tokensIn": 1,
        "tokensOut": 1,
        "waitsFor": {
          "kind": "signin",
          "site": "example"
        }
      }
    ],
    "startedAt": 1760000000000,
    "top": {
      "agentId": "agt_a1b2c3",
      "name": "example",
      "state": "working",
      "step": "example"
    }
  }
}
```
