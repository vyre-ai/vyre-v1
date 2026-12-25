# agents.update

Change an agent: name, model, fallback, account, tools, vault key names, limits, memory capture, handoffs; a broken agent.toml keeps the last good version running

| | |
|---|---|
| Module | agents |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | edit |
| Risk | medium |
| Resource | agent (/agentId) |
| Gate | authority (agents) when agents.update_changes(input) |
| Idempotency | natural |
| Offline | patch |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/agents/update |
| MCP tool | agents_update (agents) |
| CLI | none |
| Emits | agent.config_changed, agent.config_error, agent.renamed |

## Input

```ts
type In = {
  agentId: string;
  patch: Record<string, unknown>;
};
```

## Output

```ts
type Out = {
  agent: {
    agentId: string;
    name: string;
    kind?: "assistant" | "teammate" | "agent";
    chief?: boolean;
    runtime?: "vyre" | "outside";
    face: string;
    voice?: string;
    role?: string;
    team?: string;
    status: "awake" | "working" | "asleep" | "paused";
    pausedReason?: string;
    pausedBy?: string;
    ownerId: string;
    folderId: string;
    model?: string;
    fallbackModel?: string;
    helperModels?: "same_provider" | "any" | "ask";
    accountPolicy: "asker" | "key";
    accountKey?: string;
    accountFallback: Array<string>;
    memoryKey?: string;
    accountPickedBy?: string;
    workPickedBy?: string;
    workKey?: string;
    switchOnLimit?: boolean;
    toolsAllowed: Array<string>;
    toolsDenied: Array<string>;
    vaultKeys: Array<string>;
    limits: {
      runCostMicros?: number;
      dayCostMicros?: number;
      monthCostMicros?: number;
      turnsPerDay?: number;
      minutesPerRun?: number;
      tokensPerDay?: number;
    };
    captureMode: "auto" | "propose" | "auto_low_risk" | "off";
    hasComputer: boolean;
    templateVersion: number;
    createdAt: number;
    lastActiveAt?: number;
    teammateOf?: string;
    madeBy?: string;
    chatOf?: string;
  };
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- validation.bad_input
- validation.field_locked
- validation.not_found

## Example

```json
{
  "name": "example",
  "input": {
    "agentId": "agt_a1b2c3",
    "patch": {}
  },
  "output": {
    "agent": {
      "accountFallback": [
        "example"
      ],
      "accountKey": "#Team_Anthropic_Key",
      "accountPickedBy": "example",
      "accountPolicy": "asker",
      "agentId": "agt_a1b2c3",
      "captureMode": "auto",
      "chatOf": "thr_a1b2c3",
      "chief": true,
      "createdAt": 1760000000000,
      "face": "intake",
      "fallbackModel": "example",
      "folderId": "fld_a1b2c3",
      "hasComputer": true,
      "helperModels": "same_provider",
      "kind": "assistant",
      "lastActiveAt": 1760000000000,
      "limits": {
        "dayCostMicros": 1,
        "minutesPerRun": 1,
        "monthCostMicros": 1,
        "runCostMicros": 1,
        "tokensPerDay": 1,
        "turnsPerDay": 1
      },
      "madeBy": "agt_a1b2c3",
      "memoryKey": "#Team_Anthropic_Key",
      "model": "example",
      "name": "example",
      "ownerId": "usr_a1b2c3",
      "pausedBy": "example",
      "pausedReason": "example",
      "role": "example",
      "runtime": "vyre",
      "status": "awake",
      "switchOnLimit": true,
      "team": "example",
      "teammateOf": "example",
      "templateVersion": 1,
      "toolsAllowed": [
        "example"
      ],
      "toolsDenied": [
        "example"
      ],
      "vaultKeys": [
        "example"
      ],
      "voice": "example",
      "workKey": "#Team_Anthropic_Key",
      "workPickedBy": "example"
    }
  }
}
```
