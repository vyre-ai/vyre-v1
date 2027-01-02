# agents.routine.save

Create or change a routine or alarm: at a time (at, cron), or when something happens (kind watch). Its messages name who set it

| | |
|---|---|
| Module | agents |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | agents.schedule |
| Grant level | view |
| Risk | medium |
| Resource | agent (create under /agentId) |
| Gate | authority (agents) when agents.edits_other(input) |
| Idempotency | key |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/agents/routine/save |
| MCP tool | agents_routine_save (agents) |
| CLI | none |
| Emits | agent.routine_changed |

## Input

```ts
type In = {
  agentId: string;
  routineId?: string;
  title: string;
  cron?: string;
  at?: number;
  tz?: string;
  prompt: string;
  channelId?: string;
  enabled?: boolean;
  kind?: "schedule" | "watch";
  watch?: {
    on: "message" | "mail" | "health" | "happening";
    channelId?: string;
    mailboxId?: string;
    check?: string;
    event?: string;
    where?: Record<string, unknown>;
  };
  idempotencyKey: string;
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
    "agentId": "agt_a1b2c3",
    "at": 1760000000000,
    "channelId": "chn_a1b2c3",
    "cron": "0 9 * * 1-5",
    "enabled": true,
    "idempotencyKey": "idem_1",
    "kind": "schedule",
    "prompt": "example",
    "routineId": "rtn_a1b2c3",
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
  },
  "output": {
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
