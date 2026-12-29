# agents.role_line.replace

The server only: an agent's role line, replaced when it still is what the server expects

| | |
|---|---|
| Module | agents |
| Version | 1 (since 1.0.0) |
| Effects | write |
| Permission | grant only |
| Grant level | edit |
| Risk | low |
| Resource | agent (/agentId) |
| Gate | none |
| Idempotency | natural |
| Offline | online |
| Audit | none |
| Team Space only | no |
| HTTP | POST /v1/agents/role_line/replace |
| MCP tool | none |
| CLI | none |
| Emits | agent.config_changed |

## Input

```ts
type In = {
  agentId?: string;
  was?: string;
  next?: string;
  helpers?: Array<string>;
};
```

## Output

```ts
type Out = {
  role: string;
  madeAt: number;
  first?: string;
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
    "agentId": "example",
    "helpers": [
      "example"
    ],
    "next": "example",
    "was": "example"
  },
  "output": {
    "first": "example",
    "madeAt": 1,
    "role": "example"
  }
}
```
