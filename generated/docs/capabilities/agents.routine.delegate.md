# agents.routine.delegate

Hand a routine to a person (new owner) or agent (runs it); no `to` hands it back

| | |
|---|---|
| Module | agents |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | agents.schedule |
| Grant level | view |
| Risk | medium |
| Resource | agent (/agentId) |
| Gate | authority (agents) when gate.by_actor(input) |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/agents/routine/delegate |
| MCP tool | agents_routine_delegate (agents) |
| CLI | none |
| Emits | agent.routine_delegated, agent.routine_changed |

## Input

```ts
type In = {
  agentId: string;
  routineId: string;
  to?: {
    kind: "person" | "agent";
    id: string;
  };
  undo?: boolean;
};
```

## Output

```ts
type Out = {
  routine: {
    routineId: string;
    agentId: string;
    title: string;
    cron?: string;
    tz?: string;
    at?: number;
    prompt: string;
    channelId?: string;
    answersIn?: string;
    enabled: boolean;
    ownerId: string;
    lastRunAt?: number;
    nextRunAt?: number;
    kind?: "schedule" | "watch";
    watch?: {
      on: "message" | "mail" | "health" | "happening";
      channelId?: string;
      mailboxId?: string;
      check?: string;
      event?: string;
      where?: Record<string, unknown>;
    };
    setBy?: {
      kind: "person" | "agent" | "actor" | "service";
      id: string;
    };
    lastRun?: {
      runId: string;
      status: "running" | "succeeded" | "failed" | "stopped";
    };
    pausedReason?: string;
  };
  previousOwnerId: string;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- permission.role_lacks_permission
- validation.bad_input
- validation.not_found
- validation.precondition_failed

## Example

```json
{
  "name": "example",
  "input": {
    "agentId": "agt_a1b2c3",
    "routineId": "rtn_a1b2c3",
    "to": {
      "id": "example",
      "kind": "person"
    },
    "undo": true
  },
  "output": {
    "previousOwnerId": "usr_a1b2c3",
    "routine": {
      "agentId": "agt_a1b2c3",
      "answersIn": "thr_a1b2c3",
      "at": 1760000000000,
      "channelId": "chn_a1b2c3",
      "cron": "0 9 * * 1-5",
      "enabled": true,
      "kind": "schedule",
      "lastRun": {
        "runId": "run_a1b2c3",
        "status": "running"
      },
      "lastRunAt": 1760000000000,
      "nextRunAt": 1760000000000,
      "ownerId": "usr_a1b2c3",
      "pausedReason": "example",
      "prompt": "example",
      "routineId": "rtn_a1b2c3",
      "setBy": {
        "id": "usr_a1b2c3",
        "kind": "person"
      },
      "title": "example",
      "tz": "America/New_York",
      "watch": {
        "channelId": "chn_a1b2c3",
        "check": "example",
        "event": "file.created",
        "mailboxId": "mbx_a1b2c3",
        "on": "message",
        "where": {}
      }
    }
  }
}
```
