# agents.create

Create an agent (the create-agent skill ends in one Approve card): record, Agents/<name> folder with the decided file tree, template files

| | |
|---|---|
| Module | agents |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | agents.create |
| Grant level | edit |
| Risk | medium |
| Resource | space |
| Gate | authority (agents) when gate.by_actor(input) |
| Idempotency | key |
| Offline | queue |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/agents/create |
| MCP tool | agents_create (agents) |
| CLI | vyre agents create |
| Emits | agent.created |

## Input

```ts
type In = {
  name: string;
  role?: string;
  face?: string;
  team?: string;
  model?: string;
  ownerId?: string;
  computer?: boolean;
  templateKey?: string;
  tools?: {
    allowed: Array<string>;
    denied: Array<string>;
  };
  copiedTools?: boolean;
  instructions?: string;
  limits?: {
    runCostMicros?: number;
    dayCostMicros?: number;
    monthCostMicros?: number;
    turnsPerDay?: number;
    minutesPerRun?: number;
    tokensPerDay?: number;
  };
  projectId?: string;
  threadId?: string;
  sharing?: "me" | "everyone";
  idempotencyKey: string;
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
  leftOut?: Array<string>;
};
```

## Errors

- internal.unexpected
- permission.above_clearance
- permission.no_grant
- permission.role_lacks_permission
- validation.bad_input
- validation.duplicate

## Example

```json
{
  "name": "example",
  "input": {
    "computer": true,
    "copiedTools": true,
    "face": "example",
    "idempotencyKey": "idem_1",
    "instructions": "example",
    "limits": {
      "dayCostMicros": 1,
      "minutesPerRun": 1,
      "monthCostMicros": 1,
      "runCostMicros": 1,
      "tokensPerDay": 1,
      "turnsPerDay": 1
    },
    "model": "example",
    "name": "Intake",
    "ownerId": "usr_a1b2c3",
    "projectId": "example",
    "role": "example",
    "sharing": "me",
    "team": "example",
    "templateKey": "example",
    "threadId": "thr_a1b2c3",
    "tools": {
      "allowed": [
        "example"
      ],
      "denied": [
        "example"
      ]
    }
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
    },
    "leftOut": [
      "example"
    ]
  }
}
```
