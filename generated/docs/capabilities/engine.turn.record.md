# engine.turn.record

Record a turn the in-process engine ran for a chat (started, then completed, failed or cancelled) under the engine's own turn id, so the turn list, review sampling and the agent's Working status see it; a repeat answers with what is already recorded

| | |
|---|---|
| Module | engine |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | edit |
| Risk | low |
| Resource | space |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/engine/turn/record |
| MCP tool | none |
| CLI | none |
| Emits | turn.started, turn.completed, turn.failed, turn.cancelled, agent.task_finished, agent.blocked |

## Input

```ts
type In = {
  threadId: string;
  turnId: string;
  agentId: string;
  phase: "started" | "waiting" | "completed" | "failed" | "cancelled";
  qseq: number;
  asker?: string;
  engine?: string;
  model?: string;
  accountRef?: string;
  tokensIn?: number;
  tokensOut?: number;
  costMicros?: number;
  code?: string;
  message?: string;
  reason?: string;
  stoppedBy?: {
    id: string;
    kind: "person" | "guest" | "agent" | "system";
  };
  resetsAt?: number;
  waits?: number;
  goalWake?: string;
  did?: Array<string>;
  info?: {
    effort?: string;
    account?: {
      ref: string;
      driver: string;
      provider: string;
      kind: "api_key" | "subscription";
      shared?: boolean;
      spaceKey?: boolean;
    };
    parkedAt?: number;
    firstTokenAt?: number;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
    reasoningTokens?: number;
    contextTokens?: number;
    contextWindow?: number;
    costUsd?: number;
    paid?: string;
    writes?: Array<{
        at: number;
        tokens: number;
        ms: number;
      }>;
    tools: Array<{
        id: string;
        name: string;
        detail?: string;
        startedAt: number;
        endedAt?: number;
        ok?: boolean;
        held?: string;
        mark?: string;
      }>;
    switches: Array<{
        at: number;
        from: string;
        to: string;
        why: string;
      }>;
    notes?: Array<string>;
    parts?: {
      seq: number;
      sizes: Record<string, Record<string, number>>;
    };
  };
};
```

## Output

```ts
type Out = {
  turn: {
    turnId: string;
    threadId: string;
    agentId: string;
    asker: string;
    accountRef?: string;
    engine: string;
    model: string;
    state: "queued" | "running" | "waiting" | "completed" | "failed" | "cancelled";
    traceId: string;
    runId?: string;
    startedAt: number;
    endedAt?: number;
    tokensIn: number;
    tokensOut: number;
    costMicros: number;
    error?: {
      code: string;
      message: string;
      next: Array<{
          kind: string;
          label: string;
        }>;
      traceId: string;
    };
    waitsUntil?: number;
    nodeId?: string;
    stoppedBy?: {
      id: string;
      kind: "person" | "guest" | "agent" | "system";
    };
    ranOn?: Array<{
        kind: "computer" | "server" | "space";
        name: string;
        note?: string;
      }>;
  };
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
    "accountRef": "#Team_Anthropic_Key",
    "agentId": "agt_a1b2c3",
    "asker": "example",
    "code": "example",
    "costMicros": 1,
    "did": [
      "example"
    ],
    "engine": "example",
    "goalWake": "example",
    "info": {
      "account": {
        "driver": "example",
        "kind": "api_key",
        "provider": "example",
        "ref": "#Team_Anthropic_Key",
        "shared": true,
        "spaceKey": true
      },
      "cacheReadTokens": 1,
      "cacheWriteTokens": 1,
      "contextTokens": 1,
      "contextWindow": 1,
      "costUsd": 1,
      "effort": "high",
      "firstTokenAt": 1760000000000,
      "notes": [
        "example"
      ],
      "paid": "example",
      "parkedAt": 1760000000000,
      "parts": {
        "seq": 1,
        "sizes": {}
      },
      "reasoningTokens": 1,
      "switches": [
        {
          "at": 1760000000000,
          "from": "example",
          "to": "example",
          "why": "example"
        }
      ],
      "tools": [
        {
          "detail": "example",
          "endedAt": 1760000000000,
          "held": "tsk_a1b2c3",
          "id": "example",
          "mark": "example",
          "name": "example",
          "ok": true,
          "startedAt": 1760000000000
        }
      ],
      "writes": [
        {
          "at": 1760000000000,
          "ms": 1,
          "tokens": 1
        }
      ]
    },
    "message": "example",
    "model": "example",
    "phase": "started",
    "qseq": 1,
    "reason": "example",
    "resetsAt": 1760000000000,
    "stoppedBy": {
      "id": "example",
      "kind": "person"
    },
    "threadId": "thr_a1b2c3",
    "tokensIn": 1,
    "tokensOut": 1,
    "turnId": "trn_a1b2c3",
    "waits": 1760000000000
  },
  "output": {
    "turn": {
      "accountRef": "#Team_Anthropic_Key",
      "agentId": "agt_a1b2c3",
      "asker": "example",
      "costMicros": 1,
      "endedAt": 1760000000000,
      "engine": "example",
      "error": {
        "code": "example",
        "message": "example",
        "next": [
          {
            "kind": "example",
            "label": "example"
          }
        ],
        "traceId": "0123456789abcdef0123456789abcdef"
      },
      "model": "example",
      "nodeId": "example",
      "ranOn": [
        {
          "kind": "computer",
          "name": "Dana's MacBook",
          "note": "Moved from Dana's MacBook because it was busy, 4 of 4 turns running"
        }
      ],
      "runId": "run_a1b2c3",
      "startedAt": 1760000000000,
      "state": "queued",
      "stoppedBy": {
        "id": "example",
        "kind": "person"
      },
      "threadId": "thr_a1b2c3",
      "tokensIn": 1,
      "tokensOut": 1,
      "traceId": "0123456789abcdef0123456789abcdef",
      "turnId": "trn_a1b2c3",
      "waitsUntil": 1760000000000
    }
  }
}
```
