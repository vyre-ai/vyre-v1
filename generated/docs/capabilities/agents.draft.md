# agents.draft

Who is joining: a role, a team and first duties drafted from one sentence, with the agents you already have that are close to it. Makes nothing

| | |
|---|---|
| Module | agents |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | agents.create |
| Grant level | edit |
| Risk | medium |
| Resource | space |
| Gate | none |
| Idempotency | none |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/agents/draft |
| MCP tool | agents_draft (agents) |
| CLI | none |
| Emits | none |

## Input

```ts
type In = {
  sentence: string;
};
```

## Output

```ts
type Out = {
  role: string;
  team?: string;
  instructions?: string;
  drafted: boolean;
  similar: Array<{
      agentId: string;
      name: string;
      role?: string;
    }>;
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
    "sentence": "example"
  },
  "output": {
    "drafted": true,
    "instructions": "example",
    "role": "example",
    "similar": [
      {
        "agentId": "agt_a1b2c3",
        "name": "example",
        "role": "example"
      }
    ],
    "team": "example"
  }
}
```
